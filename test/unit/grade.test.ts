import { describe, expect, test } from "vitest";
import { isPlaced, type Board } from "../../src/circuit/board.ts";
import { Trace } from "../../src/instruments/trace.ts";
import { layout } from "../../src/content/layout.ts";
import type { Check } from "../../src/content/schema.ts";
import { Simulation, type Damage, type Readings } from "../../src/emulator/simulation.ts";
import { fits, grade, LIT_AMPS, type Rig } from "../../src/grader/grade.ts";

const WIRED = ["resistor 330 e25 e29", "led red d29 d30", "wire red 3V3 a25", "wire black GND a30"];
const real = (lines: string[], checks: Check[]) => {
  const board = layout(lines);
  return grade(checks, board, new Simulation(board));
};
const reason = (result: ReturnType<typeof grade>) => (result.passed ? "passed" : result.reason);

/** A rig that does what a test says, millisecond by millisecond. `now` is the time since the start, from 1 in the first step. */
type Script = {
  amps?: (id: string, now: number) => number;
  volts?: (point: string, now: number) => number | undefined;
  serial?: (now: number) => string;
  faults?: (now: number) => string[];
  damage?: (now: number) => Damage | undefined;
  meter?: (now: number) => Readings["meter"];
  /** The voltage changes at a probed point during the millisecond before `now`, as times in microseconds from the start of that millisecond. */
  wave?: (now: number) => [us: number, volts: number][];
  values?: (now: number) => Record<string, number>;
  schedule?: Rig["schedule"];
};

function fake(script: Script) {
  let now = 0;
  const done: string[] = [];
  const boards: Board[] = [];
  const probed: string[] = [];
  const trace = new Trace();
  const rig: Rig = {
    onSerial: () => {},
    onDamage: () => {},
    step: () => {
      for (const [us, volts] of script.wave?.(now + 1) ?? []) trace.jump(now * 1e6 + us * 1000, volts);
      now++;
      if (probed.length > 0 && trace.last > -Infinity) trace.jump(now * 1e6, trace.at(trace.last));
      for (const char of script.serial?.(now) ?? "") rig.onSerial(char.charCodeAt(0));
      const damage = script.damage?.(now);
      if (damage) rig.onDamage(damage);
    },
    press: (id, down) => void done.push(`${now}: ${down ? "press" : "release"} ${id}`),
    send: (text) => void done.push(`${now}: send ${text}`),
    amps: (id) => script.amps?.(id, now) ?? 0,
    volts: (point) => script.volts?.(point, now),
    readings: () => ({ leds: {}, hardFault: false, values: script.values?.(now) ?? {}, supply: null, faults: script.faults?.(now) ?? [], meter: script.meter?.(now) ?? null }),
    get nanos() { return now * 1e6; },
    get schedule() { return script.schedule ?? []; },
    setBoard: (next) => void boards.push(next),
    probe: (point) => {
      probed.push(point);
      return script.wave && trace;
    },
  };
  return { rig, done, boards, probed, time: () => now };
}

const FOUR = ["led red d29 d30", "led yellow d32 d33", "led green d35 d36"];
const judge = (checks: Check[], script: Script, lines = FOUR) => grade(checks, layout(lines), fake(script).rig);
const why = (checks: Check[], script: Script, lines = FOUR) => reason(judge(checks, script, lines));
const ID: Record<string, string> = { led1: "red", led2: "yellow", led3: "green" };

/** LEDs that show a sequence of states, each for some ms, again and again. */
function shows(...states: [lit: string, ms: number][]): Script["amps"] {
  const period = states.reduce((sum, [, ms]) => sum + ms, 0);
  return (id, now) => {
    let at = (now - 1) % period;
    const [lit] = states.find(([, ms]) => (at -= ms) < 0)!;
    return lit.split("+").includes(ID[id]) ? 0.004 : 0;
  };
}

describe("lit and dark", () => {
  const amps = (a: number) => ({ amps: () => a });

  test("half a milliamp is where an LED starts to count as lit", () => {
    expect(why([{ lit: "red" }], amps(0.00051))).toBe("passed");
    expect(why([{ dark: "red" }], amps(0.00049))).toBe("passed");
  });

  test("an LED counts as lit only above the threshold", () => {
    expect(why([{ lit: "red" }], amps(LIT_AMPS * 1.01))).toBe("passed");
    expect(why([{ lit: "red" }], amps(LIT_AMPS))).toContain("red LED");
    expect(why([{ dark: "red" }], amps(LIT_AMPS))).toBe("passed");
    expect(why([{ dark: "red" }], amps(LIT_AMPS * 1.01))).toBe("The red LED lit up, and it should be dark here.");
  });

  test("they are watched for as long as they are asked to be, a millisecond if not said", () => {
    const run = (check: Check) => {
      const rig = fake(amps(check && "lit" in check ? 0.004 : 0));
      grade([check], layout(FOUR), rig.rig);
      return rig.time();
    };
    expect(run({ lit: "red" })).toBe(1);
    expect(run({ lit: "red", for: 7 })).toBe(7);
    expect(run({ dark: "red" })).toBe(1);
    expect(run({ dark: "red", for: 7 })).toBe(7);
    expect(why([{ lit: "red", for: 5 }], { amps: (_, now) => (now < 5 ? 0.004 : 0) })).toBe("The red LED went dark, and it should stay lit.");
    expect(why([{ dark: "red", for: 5 }], { amps: (_, now) => (now === 5 ? 0.004 : 0) })).toContain("should be dark here");
  });

  test("a current has a range, with its ends in it", () => {
    const at = (a: number) => why([{ lit: "red", mA: [3, 6] }], amps(a / 1000));
    expect(at(3)).toBe("passed");
    expect(at(6)).toBe("passed");
    expect(at(2.999)).toContain("Use a smaller resistor.");
    expect(at(5.999)).toBe("passed");
    expect(at(6.001)).toContain("Use a larger resistor.");
    expect(at(2.9)).toBe("The red LED carries 2.9 mA. It should carry 3 to 6 mA. Use a smaller resistor.");
    expect(at(6.1)).toBe("The red LED carries 6.1 mA. It should carry 3 to 6 mA. Use a larger resistor.");
  });

  test("a missing LED, button or wire is said in words", () => {
    expect(why([{ lit: "blue" }], {})).toBe("There is no blue LED on the bench. Add one.");
    expect(why([{ press: "button" }], {})).toBe("There is no button on the bench. Add one.");
  });
});

describe("why an LED is dark, on the real circuit", () => {
  test("a wired LED passes, and one the wrong way round is told so", () => {
    expect(real(WIRED, [{ wait: 20 }, { lit: "red", mA: [3, 6] }])).toEqual({ passed: true, reason: "" });
    expect(reason(real(["resistor 330 e25 e29", "led red d30 d29", "wire red 3V3 a25", "wire black GND a30"], [{ wait: 20 }, { lit: "red" }]))).toContain("is in backwards");
  });

  test("an open row is named with its leg and hole", () => {
    expect(reason(real(WIRED.slice(0, 3), [{ lit: "red" }]))).toBe("Nothing else is connected to the short leg of the red LED, in hole d30. That row needs a wire or another part.");
    expect(reason(real(["led red d29 d30", "wire black GND a30"], [{ lit: "red" }]))).toContain("the long leg of the red LED, in hole d29");
    // A probe in the row counts as something there, and a wire that lies loose does not.
    expect(reason(real([...WIRED.slice(0, 3), "meter volts a30 GND"], [{ lit: "red" }]))).toContain("No current flows");
  });

  test("an LED on the mat and a destroyed one are told so", () => {
    const board: Board = layout([]);
    board.parts.push({ id: "led1", kind: "led", color: "red", at: { x: 0, z: 40, turn: 0 } });
    expect(reason(grade([{ lit: "red" }], board, new Simulation(board)))).toBe("The red LED is lying on the mat. Put its legs into two holes.");
    board.parts[1] = { ...board.parts[1], at: ["d29", "d30"], broken: "It burnt." };
    expect(reason(grade([{ lit: "red" }], board, new Simulation(board)))).toBe("It burnt.");
  });

  test("an LED is backwards when its short leg was more than half a volt above its long leg at any time", () => {
    const check: Check[] = [{ wait: 3 }, { lit: "red" }];
    const script = (over: number): Script => ({ volts: (point, now) => (point === "led1.1" && now === 2 ? over : undefined) });
    expect(why(check, script(0.51))).toContain("backwards");
    expect(why(check, script(0.5))).not.toContain("backwards");
    expect(why(check, { volts: (point) => (point === "led1.0" ? 3 : 0) })).not.toContain("backwards");
  });

  test("an LED with no resistor, and a short, stop the check with what happened", () => {
    expect(reason(real(["led red d29 d30", "wire red 3V3 a29", "wire black GND a30"], [{ wait: 3000 }, { lit: "red" }]))).toContain("carries 93 mA");
    expect(reason(real(["wire red 3V3 GND"], [{ wait: 100 }, { quiet: 1 }]))).toContain("3V3 is shorted to ground");
  });

  test("damage ends the check at once, and a fault within a fiftieth of a second", () => {
    const hurt = fake({ damage: (now) => (now === 7 ? { id: "led1", why: "Gone." } : undefined) });
    expect(grade([{ wait: 100 }], layout([]), hurt.rig)).toEqual({ passed: false, reason: "Gone." });
    expect(hurt.time()).toBe(7);
    const short = fake({ faults: (now) => (now >= 3 ? ["A short."] : []) });
    expect(grade([{ wait: 100 }], layout([]), short.rig)).toEqual({ passed: false, reason: "A short." });
    expect(short.time()).toBe(20);
    // A check that does not step long enough still looks at its end.
    expect(why([{ wait: 3 }], { faults: () => ["A short."] })).toBe("A short.");
  });

  test("actions happen in order, and a mistake in the grader is not the learner's", () => {
    const rig = fake({});
    expect(grade([{ wait: 2 }, { press: "button" }, { wait: 3 }, { release: "button" }, { send: "ab" }], layout(["button e40"]), rig.rig)).toEqual({ passed: true, reason: "" });
    expect(rig.done).toEqual(["2: press button1", "5: release button1", "5: send ab"]);
    const bad = fake({ amps: () => { throw new TypeError("oops"); } });
    expect(() => grade([{ lit: "red" }], layout(FOUR), bad.rig)).toThrow("oops");
  });
});

describe("an LED that comes on", () => {
  const at = (ms: number, amps = 0.004): Script => ({ amps: (_, now) => (now === ms ? amps : 0) });
  const check: Check[] = [{ lights: "red", within: 50 }];

  test("ends the wait at once, and has until the end of it", () => {
    const rig = fake(at(20));
    expect(grade(check, layout(FOUR), rig.rig)).toEqual({ passed: true, reason: "" });
    expect(rig.time()).toBe(20);
    expect(why(check, at(50))).toBe("passed");
    expect(why(check, at(51))).toContain("The red LED did not come on within 50 ms. Nothing else is connected");
    expect(why(check, at(20, LIT_AMPS))).toContain("did not come on");
    expect(why([{ lights: "blue", within: 5 }], {})).toBe("There is no blue LED on the bench. Add one.");
  });
});

describe("patterns", () => {
  const check = (pattern: string[], times = 2): Check[] => [{ pattern, times }];
  const blink = check(["red 100", "off 100"]);

  test("a time is right within a tenth, and within 10 ms for short ones", () => {
    expect([fits(110, 100), fits(90, 100), fits(111, 100), fits(89, 100)]).toEqual([true, true, false, false]);
    expect([fits(60, 50), fits(61, 50), fits(40, 50), fits(39, 50)]).toEqual([true, false, true, false]);
    expect([fits(440, 400), fits(441, 400)]).toEqual([true, false]);
  });

  test("a right blink passes, wherever in it the check started", () => {
    expect(why(blink, { amps: shows(["red", 100], ["", 100]) })).toBe("passed");
    expect(why(blink, { amps: shows(["", 100], ["red", 100]) })).toBe("passed");
    expect(why(check(["red 100", "off 100", "red 300", "off 100"]), { amps: shows(["red", 100], ["", 100], ["red", 300], ["", 100]) })).toBe("passed");
  });

  test("the watching lasts two rounds longer than it must", () => {
    const rig = fake({ amps: shows(["red", 100], ["", 100]) });
    grade(blink, layout(FOUR), rig.rig);
    expect(rig.time()).toBe(800);
  });

  test("a wrong time, a wrong order and a pattern that stops are each said", () => {
    expect(why(blink, { amps: shows(["red", 200], ["", 100]) })).toBe("The check saw the red LED lit for 200 ms. It should be 100 ms.");
    expect(why(blink, { amps: shows(["red", 100], ["", 150]) })).toBe("The check saw everything dark for 150 ms. It should be 100 ms.");
    const lights = check(["red 100", "yellow 100", "green 100"]);
    expect(why(lights, { amps: shows(["red", 100], ["green", 100], ["yellow", 100]) })).toBe("The check expected the yellow LED lit next, and saw the green LED lit.");
    expect(why(check(["red+yellow 100", "off 100"]), { amps: shows(["red+yellow", 100], ["", 100]) })).toBe("passed");
    expect(why(check(["red+yellow 100", "off 100"]), { amps: shows(["red+yellow", 200], ["", 100]) })).toContain("the red and yellow LEDs lit");
    expect(why(blink, { amps: (id, now) => (now < 350 ? shows(["red", 100], ["", 100])!(id, now) : 0) })).toContain("stopped before");
    expect(why(blink, { amps: (_, now) => (now < 100 ? 0.004 : 0) })).toContain("never saw the red LED lit");
  });

  test("lights that never change, or never light, are explained", () => {
    expect(why(blink, { amps: () => 0.004 })).toContain("Nothing changed: the red LED lit the whole time.");
    expect(why(blink, {})).toContain("red LED");
    expect(why(check(["red 100", "yellow 100"]), { amps: shows(["red", 100], ["", 100]) })).toContain("yellow LED");
    expect(why(check(["blue 100", "off 100"]), {})).toBe("There is no blue LED on the bench. Add one.");
  });

  test("as many whole states as the rounds need are enough", () => {
    // Watched for 800 ms: a cut-off dark time, four whole states, and a state that the end cuts off.
    const amps: Script["amps"] = (_, now) => (now > 450 || (now > 50 && (now - 51) % 200 < 100) ? 0.004 : 0);
    expect(why(blink, { amps })).toBe("passed");
  });

  test("a current at the threshold is dark in a pattern and in a count", () => {
    const at: Script["amps"] = (_, now) => ((now - 1) % 200 < 100 ? 0.004 : LIT_AMPS);
    expect(why(blink, { amps: at })).toBe("passed");
    expect(why([{ flashes: "red", times: 1, ms: 10 }], { amps: () => LIT_AMPS })).toContain("red LED");
    expect(why([{ flashes: "red", times: 1, ms: 10 }], { amps: (_, now) => (now === 1 || now === 11 ? 0.004 : 0) })).toBe("passed");
  });

  test("what lasts for less than 3 ms is the moment between two states", () => {
    const lights = check(["red 100", "yellow 100"]);
    expect(why(lights, { amps: shows(["red", 100], ["", 2], ["yellow", 100], ["", 2]) })).toBe("passed");
    expect(why(lights, { amps: shows(["red", 100], ["", 3], ["yellow", 100]) })).toContain("saw everything dark");
    // A flicker inside a state does not cut it in two.
    expect(why(blink, { amps: shows(["red", 50], ["", 2], ["red", 48], ["", 100]) })).toBe("passed");
  });
});

describe("flashes", () => {
  const check: Check[] = [{ flashes: "red", times: 3, ms: 1000 }];
  const flashes = (n: number): Script => ({ amps: (_, now) => (now <= n * 200 && (now - 1) % 200 < 100 ? 0.004 : 0) });

  test("each time the LED comes on counts once, for as long as the check watches", () => {
    expect(why(check, flashes(3))).toBe("passed");
    expect(why(check, flashes(2))).toBe("The red LED flashed 2 times in 1000 ms. It should flash 3 times.");
    expect(why(check, flashes(1))).toContain("flashed once");
    expect(why([{ flashes: "red", times: 1, ms: 10 }], flashes(2))).toBe("passed");
    expect(why([{ flashes: "red", times: 1, ms: 201 }], flashes(2))).toContain("It should flash once.");
    expect(why(check, {})).toContain("Nothing else is connected");
    expect(why([{ flashes: "blue", times: 1, ms: 1 }], {})).toContain("no blue LED");
  });
});

describe("the console", () => {
  const says = (text: string, at = 1): Script => ({ serial: (now) => (now === at ? text : "") });

  test("an empty line is a line, and is answered at once", () => {
    const rig = fake(says("\n"));
    expect(grade([{ prints: "a" }], layout([]), rig.rig).reason).toBe('The program printed "". The check expected "a".');
    expect(rig.time()).toBe(1);
  });

  test("lines are expected in order, and a star stands for any end", () => {
    expect(why([{ prints: "at 10*" }], says("at 12\n"))).toContain('printed "at 12"');
    expect(why([{ prints: "a" }, { prints: "b" }], says("a\r\nb\r\n"))).toBe("passed");
    expect(why([{ prints: "b" }], says("a\r\n"))).toBe('The program printed "a". The check expected "b".');
    expect(why([{ prints: "at 10*" }], says("at 10004040\n"))).toBe("passed");
    expect(why([{ prints: "at 10*" }], says("at 2000\n"))).toContain('expected "at 10*"');
    expect(why([{ prints: "at" }], says("at 2000\n"))).toContain("printed");
  });

  test("a line has a second and a half to arrive", () => {
    expect(why([{ prints: "a" }], says("a\n", 1500))).toBe("passed");
    expect(why([{ prints: "a" }], says("a\n", 1501))).toBe('The program printed nothing more. The check expected the line "a".');
    expect(why([{ prints: "a" }], says("a"))).toBe('The program printed "a" without ending the line. Put \\n at the end. The check expected "a".');
  });

  test("a line that comes later may have others before it, and has its time to arrive", () => {
    const check = (within: number): Check[] => [{ later: "up*", within }];
    const lines = (at: number): Script => ({ serial: (now) => (now === at ? "up 1\r\n" : now % 10 === 0 ? "log\r\n" : "") });
    expect(why(check(100), lines(95))).toBe("passed");
    expect(why(check(95), lines(95))).toBe("passed");
    expect(why(check(94), lines(95))).toBe('The program did not print "up*" within 94 ms.');
    // It goes on reading after that line.
    expect(why([...check(100), { prints: "log" }], lines(95))).toBe("passed");
    const late = fake({ serial: (now) => (now % 10 === 0 ? "log\n" : "") });
    grade([{ wait: 5 }, ...check(94)], layout([]), late.rig);
    expect(late.time()).toBe(99);
  });

  test("what was printed before the input was sent does not answer it", () => {
    const EARLY = 'The program printed "1" before the check sent its input, so it does not answer it. Wait for the input, then print.';
    const ask: Check[] = [{ wait: 5 }, { send: "t" }, { prints: "1" }];
    const prints = (lines: Record<number, string>): Script => ({ serial: (now) => lines[now] ?? "" });
    expect(why([...ask, { send: "t" }, { prints: "2" }], prints({ 1: "1\r\n2\r\n" }))).toBe(EARLY);
    expect(why(ask, prints({ 5: "1\n" }))).toBe(EARLY);
    expect(why(ask, prints({ 6: "1\n" }))).toBe("passed");
    // Each input needs an answer of its own.
    expect(why([...ask, { send: "t" }, { prints: "2" }], prints({ 6: "1\n2\n" }))).toContain('printed "2" before');
    // The end of the line alone is no answer, but what follows a prompt is.
    expect(why(ask, prints({ 5: "1", 6: "\r\n" }))).toBe(EARLY);
    expect(why([{ wait: 5 }, { send: "t" }, { prints: "> *" }], prints({ 5: "> ", 6: "1\n" }))).toBe("passed");
    // An empty line can be an answer too.
    expect(why([{ wait: 5 }, { send: "t" }, { prints: "*" }], prints({ 6: "\n" }))).toBe("passed");
    expect(why([{ wait: 5 }, { send: "t" }, { prints: "*" }], prints({ 5: "\n" }))).toContain('printed "" before');
    // Lines from before the input may still be read before it.
    expect(why([{ prints: "a" }, { send: "t" }, { prints: "1" }], prints({ 1: "a\n", 2: "1\n" }))).toBe("passed");
    const later: Check[] = [{ wait: 5 }, { send: "t" }, { later: "1", within: 20 }];
    expect(why(later, prints({ 1: "1\n" }))).toBe('The program did not print "1" within 20 ms.');
    expect(why(later, prints({ 1: "1\n", 9: "1\n" }))).toBe("passed");
  });

  test("quiet means that nothing more is printed, not even part of a line", () => {
    expect(why([{ prints: "a" }, { quiet: 10 }], says("a\n"))).toBe("passed");
    expect(why([{ quiet: 10 }], says("b\r\nc\n", 10))).toBe('The program printed more than it should: "b".');
    expect(why([{ quiet: 10 }], says("b", 10))).toContain('"b"');
    expect(why([{ quiet: 10 }], says("b", 11))).toBe("passed");
  });
});

describe("the meter", () => {
  const lines = ["resistor 330 e25 e29", "led red d29 d30"];
  const probed = (mode = "volts", red = "a25", black = "a29") => [...lines, `meter ${mode} ${red} ${black}`];
  const volts: Script["volts"] = (point) => ({ a25: 3.3, a29: 1.8, a30: 0, "r1.0": 3.3, "r1.1": 1.8 })[point];
  const meter = (text: string, unit = "V") => () => ({ text, unit, beeps: false });
  const check = (mode: "volts" | "amps" = "volts", reads: [number, number] = [1.2, 1.8], across: "resistor" | "led" = "resistor"): Check[] => [{ meter: mode, across, reads }];

  test("a reading in range, with the probes on both sides, passes", () => {
    expect(why(check(), { volts, meter: meter("1.500") }, probed())).toBe("passed");
    expect(why(check(), { volts, meter: meter("1.200") }, probed())).toBe("passed");
    expect(why(check(), { volts, meter: meter("1.800") }, probed())).toBe("passed");
    expect(why(check("volts", [0.5, 0.6]), { volts, meter: meter("550.0", "mV") }, probed())).toBe("passed");
  });

  test("on the real circuit the meter settles first", () => {
    const board = [...WIRED, "meter volts a25 a29"];
    expect(real(board, check())).toEqual({ passed: true, reason: "" });
    expect(real([...WIRED.slice(0, 3), "meter amps a30 GND"], [{ meter: "amps", across: "led", reads: [0.003, 0.006] }, { lit: "red" }])).toEqual({ passed: true, reason: "" });
  });

  test("every mistake has its own words", () => {
    expect(why(check(), {}, lines)).toBe("Turn the meter's dial to volts.");
    const open = layout(lines);
    open.meter = "volts";
    expect(reason(grade(check(), open, fake({}).rig))).toBe("Touch the circuit with both of the meter's probes.");
    open.leads = { "meter.red": "a25" };
    expect(reason(grade(check(), open, fake({}).rig))).toContain("both");
    open.leads = { "meter.black": "a25" };
    expect(reason(grade(check(), open, fake({}).rig))).toContain("both");
    expect(why(check("volts", [1, 2], "led"), { volts }, ["resistor 330 e25 e29", "meter volts a25 a29"])).toBe("There is no led on the bench.");
    expect(why(check(), { volts }, probed())).toBe("The meter shows nothing yet.");
    expect(why(check(), { volts, meter: meter("-1.500") }, probed())).toContain("Swap them.");
    expect(why(check(), { volts, meter: meter("1.199") }, probed())).toContain("The meter reads 1.199 V,");
    expect(why(check(), { volts, meter: meter("1.801") }, probed())).toContain("not what this circuit gives");
    expect(why(check(), { volts, meter: meter("OL") }, probed())).toContain("The meter reads OL V");
  });

  test("the meter has 600 ms to show its number", () => {
    const only = (ms: number) => why(check(), { volts, meter: (now) => (now === ms ? { text: "1.500", unit: "V", beeps: false } : null) }, probed());
    expect(only(600)).toBe("passed");
    expect(only(599)).toBe("The meter shows nothing yet.");
  });

  test("zero is not a wrong way round", () => {
    expect(why(check("volts", [-1, 1]), { volts, meter: meter("0.000") }, probed())).toBe("passed");
  });

  test("volts are only across a part when each probe is on one side of it, within 0.05 V", () => {
    const at = (red: number, black: number) => why(check(), { volts: (p) => ({ a25: red, a29: black, "r1.0": 3, "r1.1": 1.5 })[p], meter: meter("1.500") }, probed());
    expect(at(3, 1.5)).toBe("passed");
    expect(at(1.5, 3)).toBe("passed");
    expect(at(3.049, 1.451)).toBe("passed");
    expect(at(3.06, 1.5)).toBe("The probes are not across the resistor. Put one on each side of it.");
    expect(at(3, 1.44)).toContain("not across");
    expect(why(check(), { volts: (p) => ({ a25: 0.05, a29: 1.5, "r1.0": 0, "r1.1": 1.5 })[p], meter: meter("1.500") }, probed())).toBe("passed");
  });

  test("metal that nothing is connected to is at 0 V", () => {
    const floating = why(check(), { volts: (p) => ({ a25: 1.5, a29: 0, "r1.0": 1.5 })[p], meter: meter("1.500") }, probed());
    expect(floating).toBe("passed");
  });

  test("amps are read in milliamps as amps, whatever the probes' voltages", () => {
    expect(why(check("amps", [0.003, 0.006], "led"), { meter: meter("4.500", "mA") }, probed("amps"))).toBe("passed");
    expect(why(check("amps", [0.003, 0.006], "led"), { meter: meter("4.500", "A") }, probed("amps"))).toContain("4.500 A");
  });
});

/** A pin that goes up every `period` microseconds and stays up for `high` of them. */
const square = (period: number, high: number): Script["wave"] => (now) => {
  const [from, to] = [(now - 1) * 1000, now * 1000];
  const edges: [number, number][] = [];
  for (let k = Math.floor(from / period) - 1; k * period < to; k++) {
    for (const [at, volts] of [[k * period, 3.3], [k * period + high, 0]]) if (at >= from && at < to) edges.push([at - from, volts]);
  }
  return edges;
};
const PIN = ["wire yellow GP15 a25"];

describe("what a pin does", () => {
  const pulses = (hertz: number, duty: number | undefined, wave: Script["wave"]) => why([{ pulses: "GP15", hertz, duty }], { wave }, PIN);

  test("the frequency may be off by 3 percent", () => {
    expect(pulses(1000, undefined, square(1000, 500))).toBe("passed");
    expect(pulses(1000, undefined, square(1029, 500))).toBe("passed");
    expect(pulses(1000, undefined, square(1032, 500))).toBe("GP15 goes up 969 times a second. It should be 1000 times.");
    expect(pulses(1000, undefined, square(972, 500))).toBe("passed");
    expect(pulses(1000, undefined, square(969, 500))).toContain("GP15 goes up 1032 times a second");
    expect(pulses(50, undefined, square(25_000, 500))).toBe("GP15 goes up 40.0 times a second. It should be 50 times.");
  });

  test("the time that it is high may be off by 2 percent, and is only looked at when it is asked for", () => {
    expect(pulses(1000, 25, square(1000, 250))).toBe("passed");
    expect(pulses(1000, 25, square(1000, 269))).toBe("passed");
    expect(pulses(1000, 25, square(1000, 231))).toBe("passed");
    expect(pulses(1000, 25, square(1000, 271))).toBe("GP15 is high for 27 % of the time. It should be 25 %.");
    expect(pulses(1000, 25, square(1000, 229))).toContain("is high for 23 %");
    expect(pulses(1000, undefined, square(1000, 900))).toBe("passed");
  });

  test("exactly 3 and exactly 2 percent are still good", () => {
    // 103 periods in 50 ms, from 2 ms on.
    const rises = Array.from({ length: 104 }, (_, k) => 2000 + Math.round((k * 50_000_000) / 103) / 1000);
    const edges = [[0, 0] as [number, number], ...rises.flatMap((us): [number, number][] => [[us, 3.3], [us + 100, 0]])];
    const wave = (now: number) => edges.filter(([us]) => Math.floor(us / 1000) === now - 1).map(([us, volts]): [number, number] => [us - (now - 1) * 1000, volts]);
    expect(pulses(2000, undefined, wave)).toBe("passed");
    expect(pulses(1999, undefined, wave)).toContain("GP15 goes up 2060 times a second.");
    const quarter: Script["wave"] = (now) => (now === 1 ? [[0, 0]] : [[0, 4], [250, 0]]);
    expect(pulses(1000, 23, quarter)).toBe("passed");
    expect(pulses(1000, 22, quarter)).toContain("is high for 25 %");
  });

  test("what counts is the time between the levels, wherever the lower one is", () => {
    const raised: Script["wave"] = (now) => (now === 1 ? [[0, 1]] : [[0, 3], [250, 1]]);
    expect(pulses(1000, 25, raised)).toBe("passed");
  });

  test("a slow signal is watched for six periods, and a fast one for 100 ms", () => {
    const watched = (hertz: number) => {
      const rig = fake({ wave: square(1e6 / hertz, 1e5 / hertz) });
      expect(grade([{ pulses: "GP15", hertz }], layout(PIN), rig.rig).passed).toBe(true);
      expect(rig.probed).toEqual(["pico.19"]);
      return rig.time();
    };
    expect(watched(1000)).toBe(100);
    expect(watched(20)).toBe(300);
    expect(watched(7)).toBe(858);
  });

  test("a pin that stands still, or goes up only once, is told so", () => {
    expect(pulses(1000, undefined, (now) => (now === 1 ? [[0, 0]] : []))).toBe("GP15 should go up and down 1000 times a second. The check saw it go up 0 times in 100 ms.");
    expect(pulses(1000, undefined, (now) => (now === 1 ? [[0, 0]] : now === 5 ? [[0, 3.3]] : []))).toContain("go up once in 100 ms");
    expect(pulses(20, undefined, (now) => (now === 1 ? [[0, 0]] : now === 50 || now === 100 ? [[0, 3.3], [100, 0]] : []))).toBe("passed");
    expect(pulses(1000, undefined, undefined)).toBe("Nothing is connected to GP15.");
  });

  test("a steady level has no pulse in it, however short", () => {
    const steady = (wave: Script["wave"]) => why([{ steady: "GP15", for: 50 }], { wave }, PIN);
    const start: [number, number][] = [[0, 3.3]];
    expect(steady((now) => (now === 1 ? start : []))).toBe("passed");
    expect(steady((now) => (now === 1 ? start : now === 20 ? [[10, 0], [12.5, 3.3]] : []))).toContain("GP15 should keep its level for 50 ms, and there was a pulse of 2.5 µs.");
    expect(steady((now) => (now === 1 ? start : now === 20 ? [[10, 0], [510, 3.3]] : []))).toContain("a pulse of 500.0 µs.");
    expect(steady((now) => (now === 1 ? start : now === 20 ? [[10, 0]] : now === 23 ? [[510, 3.3]] : []))).toContain("a pulse of 3.5 ms.");
    expect(steady((now) => (now === 1 ? start : now === 20 ? [[0, 0]] : now === 21 ? [[0, 3.3]] : []))).toContain("a pulse of 1.0 ms.");
    expect(steady((now) => (now === 1 ? start : now === 50 ? [[999, 0]] : []))).toContain("and it changed.");
    expect(steady((now) => (now === 1 ? start : now === 51 ? [[0, 0]] : []))).toBe("passed");
  });

  /** The pin is high from the first to the second time of each pair, in ms. */
  const high = (...times: [number, number][]): Script["wave"] => (now) => [
    ...(now === 1 ? [[0, 0] as [number, number]] : []),
    ...times.flatMap(([up, down]) => [[up, 3.3], [down, 0]]).filter(([ms]) => Math.floor(ms) === now - 1).map(([ms, volts]): [number, number] => [(ms - now + 1) * 1000, volts]),
  ];

  test("the longest time that a pin is high has to stay below its limit", () => {
    const longest = (wave: Script["wave"], below = 8) => why([{ longest: "GP15", below, for: 100 }], { wave }, PIN);
    expect(longest(high([10, 12], [30, 37.9], [50, 51]))).toBe("passed");
    expect(longest(high([10, 12], [30, 38], [50, 51]))).toBe("GP15 was high for 8.0 ms at one time. It should always be less than 8 ms.");
    expect(longest(high([10, 11], [80, 200]))).toContain("GP15 was high for 20.0 ms");
    expect(longest(high([95, 200]))).toBe("passed");
    // A pulse without any length does not last until the next one ends.
    expect(longest(high([10, 10], [30, 31]))).toBe("passed");
    expect(longest(high([200, 201]))).toBe("GP15 never went high in 100 ms.");
  });

  test("a rhythm is judged by its worst beat", () => {
    const rhythm = (...ups: number[]) => why([{ rhythm: "GP15", every: 10, within: 0.5, for: 100 }], { wave: high(...ups.map((up): [number, number] => [up, up + 1])) }, PIN);
    expect(rhythm(5, 15, 25)).toBe("passed");
    expect(rhythm(5, 15.5, 25, 35)).toBe("passed");
    expect(rhythm(5, 15, 25.625, 35, 45)).toBe("GP15 went up 10.63 ms after the last time. It should be 10 ms, and at most 0.5 ms more or less.");
    expect(rhythm(5, 15.25, 24.5, 34.5)).toContain("GP15 went up 9.25 ms after");
    // How long each pulse is does not matter.
    expect(why([{ rhythm: "GP15", every: 10, within: 0.5, for: 100 }], { wave: high([5, 6], [15, 19], [25, 26]) }, PIN)).toBe("passed");
    expect(rhythm(5, 15)).toBe("GP15 should go up every 10 ms. The check saw it go up 2 times in 100 ms.");
  });

  /** A UART that says a text at some baud, one byte every 2 ms from 3 ms on. */
  const says = (text: string, baud: number, isWhole = true): Script["wave"] => (now) => {
    if (now === 1) return [[0, 3.3]];
    const byte = text.charCodeAt((now - 4) / 2);
    if (now % 2 || Number.isNaN(byte)) return [];
    return [0, ...Array.from({ length: 8 }, (_, i) => (byte >> i) & 1), isWhole ? 1 : 0, 1].map((bit, i) => [(i * 1e6) / baud, bit * 3.3]);
  };

  test("the bytes on a wire are read at the speed that is asked for", () => {
    const uart = (wave: Script["wave"]) => why([{ wait: 1 }, { uart: "GP15", baud: 19200, says: "OK", for: 30 }], { wave }, PIN);
    expect(uart(says("say OK now", 19200))).toBe("passed");
    expect(uart(says("KO", 19200))).toBe('The check read "KO" on GP15. It expected "OK".');
    expect(uart(says("OK", 19200, false))).toBe("The bytes on GP15 make no sense at 19200 baud. The sender uses another speed.");
    expect(uart((now) => (now === 1 ? [[0, 3.3]] : []))).toBe("Nothing was sent on GP15.");
  });

  test("only what is sent while the check listens counts, and a byte that is cut off at the end does not", () => {
    const uart = (wave: Script["wave"]) => why([{ wait: 40 }, { uart: "GP15", baud: 19200, says: "OK", for: 30 }], { wave }, PIN);
    const late = says("OK", 19200)!;
    expect(uart((now) => (now === 1 ? [[0, 3.3]] : now > 40 ? late(now - 40) : []))).toBe("passed");
    expect(uart((now) => (now === 1 ? [[0, 3.3]] : now === 70 ? [[800, 0]] : now > 40 ? late(now - 40) : []))).toBe("passed");
  });

  test("the peak has to stay below its limit", () => {
    const peak = (volts: number) => why([{ peak: "GP15", below: 10, for: 5 }], { wave: (now) => (now === 1 ? [[0, 1]] : now === 3 ? [[10, volts], [20, 0]] : []) }, PIN);
    expect(peak(9.9)).toBe("passed");
    expect(peak(10)).toBe("The voltage at GP15 goes up to 10 V. It should stay below 10 V.");
  });
});

describe("tasks", () => {
  /** Slices from the times at which they begin, in ms. A "+" after a name means that it goes on. */
  const plan = (...slices: [ms: number, name: string][]): Script => ({ schedule: slices.map(([ms, name]) => ({ task: name.replace("+", ""), from: ms * 1e6, resumed: name.endsWith("+") })) });
  /** `a` starts at each of these times and works for a millisecond. */
  const starts = (...times: number[]) => plan(...times.flatMap((ms): [number, string][] => [[ms, "a"], [ms + 1, "IDLE"]]));

  test("a task starts its work at an even pace, within 2 ms or a tenth", () => {
    const every = (script: Script, period: number, ms = 200) => why([{ task: "a", every: period, for: ms }], script);
    expect(every(starts(0, 10, 20), 10)).toBe("passed");
    expect(every(starts(0, 12, 22, 30), 10)).toBe("passed");
    expect(every(starts(0, 12.5, 22), 10)).toBe('The task "a" started its work 12.5 ms after the last time. It should be every 10 ms.');
    expect(every(starts(0, 10, 17.5), 10)).toContain("7.5 ms after the last time");
    expect(every(starts(0, 55, 110), 50)).toBe("passed");
    expect(every(starts(0, 50, 105.5), 50)).toContain("55.5 ms after the last time");
    expect(every(starts(0, 10), 10)).toBe('The task "a" should start its work every 10 ms. It started 2 times in 200 ms.');
    // What it goes on with after another task cut in is no new start.
    expect(every(plan([0, "a"], [3, "b"], [4, "a+"], [10, "a"], [20, "a"]), 10)).toBe("passed");
  });

  test("only starts during the check count, the first moment included", () => {
    const later = (script: Script) => why([{ wait: 5 }, { task: "a", every: 10, for: 100 }], script);
    expect(later(starts(0, 5, 15, 25))).toBe("passed");
    expect(later(starts(4, 15, 25))).toContain("started 2 times");
  });

  test("a task that never ran, and a program without tasks, are said", () => {
    const every: Check[] = [{ task: "a", every: 10, for: 50 }];
    expect(why(every, {})).toBe("No FreeRTOS task runs. Create the tasks, then call vTaskStartScheduler().");
    expect(why(every, plan([0, "IDLE"], [3, "b"], [4, "c"], [5, "b"], [6, "IDLE"]))).toBe('No task with the name "a" ran. These did: b, c.');
    expect(why(every, plan([0, "IDLE"]))).toBe('No task with the name "a" ran. None of your tasks did.');
    // One that ran before the check, and not in it, did not run.
    expect(why([{ wait: 20 }, ...every], plan([0, "a"], [20, "b"]))).toBe('No task with the name "a" ran. These did: b.');
    expect(why([{ wait: 20 }, ...every], plan([0, "a"], [21, "b"]))).toContain('The task "a" should start');
  });

  test("a share is of the time that the check watched", () => {
    const share = (low: number, high: number, script: Script) => why([{ wait: 10 }, { task: "a", share: [low, high], for: 100 }], script);
    // 10 ms at the start, 5 in the middle, and 10 at the end.
    const script = plan([0, "a"], [20, "IDLE"], [50, "a"], [55, "IDLE"], [100, "a+"]);
    expect(share(25, 30, script)).toBe("passed");
    expect(share(20, 25, script)).toBe("passed");
    expect(share(26, 30, script)).toBe('The task "a" had the core for 25 % of the time. It should be 26 to 30 %.');
    expect(share(20, 24, script)).toContain("for 25 % of the time");
    expect(share(0, 5, plan([0, "IDLE"]))).toBe("passed");
    expect(share(5, 6, plan([0, "IDLE"], [50, "a"], [55, "IDLE"]))).toBe("passed");
  });

  test("tasks start in turn, wherever the check comes in", () => {
    const order = (script: Script) => why([{ order: ["a", "b", "c"], for: 100 }], script);
    const turns = (names: string) => plan(...[...names].map((name, i): [number, string] => [i, name === "-" ? "IDLE" : name]));
    expect(order(turns("abc-abc"))).toBe("passed");
    expect(order(turns("cab-xcab"))).toBe("passed");
    expect(order(turns("abc-acb"))).toBe('After the task "a" the check expected "b" to start, and "c" did.');
    expect(order(turns("acabcabc"))).toContain('and "c" did.');
    expect(order(turns("abca-b"))).toBe("The tasks a, b, c should run in turn, again and again. In 100 ms they started only 5 times in all.");
    expect(order(turns("abab"))).toBe('No task with the name "c" ran. These did: a, b.');
    expect(order(plan([0, "a"], [1, "b"], [2, "a+"], [3, "c"], [4, "a"], [5, "b"], [6, "c"]))).toBe("passed");
    expect(why([{ wait: 2 }, { order: ["a", "b"], for: 50 }], turns("aababab"))).toBe("passed");
  });
});

describe("voltages, numbers and things that move", () => {
  test("a voltage is the mean over 20 ms, with the ends of the range in it", () => {
    const volts = (at: Script["volts"]) => why([{ volts: "a25", reads: [1, 2] }], { volts: at }, PIN);
    expect(volts(() => 1)).toBe("passed");
    expect(volts(() => 2)).toBe("passed");
    expect(volts(() => 0.99)).toBe("a25 is at 0.99 V. It should be at 1 to 2 V.");
    expect(volts(() => 2.01)).toContain("a25 is at 2.01 V");
    expect(volts((_, now) => (now === 1 ? 20 : 0.5))).toBe("passed");
    expect(volts((_, now) => (now === 1 ? 10 : 0.5))).toContain("a25 is at 0.97 V");
    expect(volts((_, now) => (now === 20 ? 20 : 0.5))).toBe("passed");
    expect(volts(() => undefined)).toBe("Nothing is connected to a25.");
  });

  test("the first number in the rest of a line has a range", () => {
    const line = (text: string, want = "t*") => why([{ prints: want, between: [-5, 10] }], { serial: (now) => (now === 1 ? `${text}\n` : "") });
    for (const good of ["t-5", "t 10 C", "t = 3.5 of 99", "t9"]) expect(line(good), good).toBe("passed");
    expect(line("t 10.5")).toBe('The program printed "t 10.5". The number should be from -5 to 10.');
    expect(line("t -5.1")).toContain("The number should be from -5 to 10.");
    expect(line("t none")).toBe('The program printed "t none". The check expected a number there.');
    expect(line("t2 7", "t2*")).toBe("passed");
    expect(line("t20 7", "t2*")).toBe("passed");
    expect(line("x 7")).toBe('The program printed "x 7". The check expected "t*".');
  });

  test("a servo, a buzzer and a motor each have their own room for error", () => {
    const LINES = ["servo e40", "piezo e45", "motor e50 e51"];
    const does = (check: Check, values: Record<string, number>) => why([check], { values: () => values }, LINES);
    expect(does({ servo: 90 }, { servo1: 94 })).toBe("passed");
    expect(does({ servo: 90 }, { servo1: 86 })).toBe("passed");
    expect(does({ servo: 90 }, { servo1: 94.1 })).toBe("The servo's arm is at 94°. It should be at 90°.");
    expect(does({ servo: 90 }, { servo1: 85.9 })).toContain("at 86°");
    expect(does({ tone: 1000 }, { piezo1: 1030 })).toBe("passed");
    expect(does({ tone: 1000 }, { piezo1: 970 })).toBe("passed");
    expect(does({ tone: 1000 }, { piezo1: 1031 })).toBe("The buzzer sounds at 1031 Hz. It should be 1000 Hz.");
    expect(does({ tone: 1000 }, { piezo1: 0 })).toBe("The buzzer is silent. It should sound at 1000 Hz.");
    expect(does({ tone: 1000 }, { piezo1: 1 })).toBe("The buzzer sounds at 1 Hz. It should be 1000 Hz.");
    expect(does({ motor: [10, 20] }, { motor1: 10 })).toBe("passed");
    expect(does({ motor: [10, 20] }, { motor1: -20 })).toBe("passed");
    expect(does({ motor: [10, 20] }, { motor1: 9 })).toBe("The motor turns 9 times a second. It should be 10 to 20 times.");
    expect(does({ motor: [10, 20] }, { motor1: 21 })).toContain("turns 21 times");
    expect(does({ motor: [10, 20] }, {})).toBe("The motor stands still.");
    expect(why([{ servo: 90 }], {}, [])).toBe("There is no servo on the bench. Add one.");
  });

  test("a check can touch a sensor, turn the knob and lean the accelerometer", () => {
    const rig = fake({});
    const board = layout(["ldr e40 e42", "pot e45", "accelerometer a50"]);
    expect(grade([{ press: "ldr" }, { wait: 2 }, { release: "ldr" }, { turn: 0.25 }, { tilt: [5, -5] }, { quiet: 1 }], board, rig.rig)).toEqual({ passed: true, reason: "" });
    expect(rig.done).toEqual(["0: press ldr1", "2: release ldr1"]);
    expect(rig.boards).toHaveLength(2);
    expect(rig.boards[0].parts.find(({ kind }) => kind === "pot")).toMatchObject({ set: 0.25 });
    // The second change keeps the first one.
    expect(rig.boards[1].parts.filter(isPlaced).slice(2)).toMatchObject([{ kind: "pot", set: 0.25 }, { kind: "accelerometer", tilt: [5, -5] }]);
    expect(why([{ press: "thermometer" }], {})).toBe("There is no temperature sensor on the bench. Add one.");
    expect(why([{ turn: 1 }], {})).toBe("There is no potentiometer on the bench. Add one.");
  });
});
