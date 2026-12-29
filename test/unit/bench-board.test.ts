import { describe, expect, test } from "vitest";
import {
  HOLES, LEADS, addPart, addWire, adjust, bodySpot, describePoint, emptyBoard, findPoint, holesAt, moveLead, readBoard, remove, replacePart, taken, turnPart, turnsOf, type Board, type Spec,
} from "../../src/circuit/board.ts";

const put = (spec: Spec, first: string, board = emptyBoard(), turn = 0) => addPart(board, spec, holesAt(spec, first, turn)!);

describe("bodies", () => {
  test("hide the holes below them, whichever way they are turned", () => {
    const hidden = (board: Board, id: string) => [...taken(board)].filter(([, by]) => by === id).map(([hole]) => hole).sort();
    // The sensor's pins are in row a, so its board hangs over the near rails.
    const sensor = put({ kind: "thermometer" }, "a40");
    const holes = hidden(sensor, "temp1");
    expect(holes).toEqual(["a39", "a40", "a41", "a42", "a43", "a44", "bottom+31", "bottom+32", "bottom+33", "bottom+34", "bottom+35", "bottom-31", "bottom-32", "bottom-33", "bottom-34", "bottom-35"]);
    const turned = put({ kind: "thermometer" }, "j43", emptyBoard(), 2);
    expect(hidden(turned, "temp1").some((hole) => hole.startsWith("bottom"))).toBe(false);
    expect(hidden(turned, "temp1").some((hole) => hole.startsWith("top"))).toBe(true);
    // By a quarter, its pins go up a column, and its board lies to one side of them or the other.
    const rows = (turn: number, first: string) => [...new Set(hidden(put({ kind: "thermometer" }, first, emptyBoard(), turn), "temp1").filter((hole) => /^[a-j]/.test(hole) && !/^bottom/.test(hole)).map((hole) => Number(hole.slice(1))))].sort((a, b) => a - b);
    expect(rows(1, "a40")).toEqual([40, 41, 42, 43, 44]);
    expect(rows(3, "d40")).toEqual([36, 37, 38, 39, 40]);
  });

  test("need room, and give it back", () => {
    const board = addPart(emptyBoard(), { kind: "resistor", ohms: 330 }, ["b42", "b46"]);
    expect(() => put({ kind: "thermometer" }, "c40", board)).toThrow("The temperature sensor has no room there: r1 is in hole b42, below it.");
    expect(() => addWire(put({ kind: "thermometer" }, "c40"), "red", ["b41", "j60"])).toThrow("Hole b41 is taken by temp1.");
    expect(put({ kind: "thermometer" }, "c40", remove(board, "r1")).parts).toHaveLength(2);
    expect(() => addPart(emptyBoard(), { kind: "npn" }, ["a40", "a41", "a43"])).toThrow("The 2N3904 transistor does not fit there.");
    expect(() => addPart(emptyBoard(), { kind: "button" }, ["a40", "a41", "a42", "a43"])).toThrow("Put it across the trench");
  });

  test("turn by quarters where their shape allows it", () => {
    expect(turnsOf({ kind: "npn" }, ["a40", "a41", "a42"])).toBe(0);
    expect(turnsOf({ kind: "npn" }, ["a40", "b40", "c40"])).toBe(1);
    expect(turnsOf({ kind: "npn" }, ["a42", "a41", "a40"])).toBe(2);
    expect(turnsOf({ kind: "npn" }, ["c40", "b40", "a40"])).toBe(3);
    expect(turnsOf({ kind: "npn" }, ["a40", "a41", "b41"])).toBeUndefined();
    expect(turnPart(put({ kind: "npn" }, "a40"), "q1").parts[1].at).toEqual(["a40", "b40", "c40"]);
  });

  test("of motors and servos lie behind the board, side by side", () => {
    let board = addPart(emptyBoard(), { kind: "motor" }, ["j40", "j41"]);
    board = put({ kind: "servo" }, "j45", board);
    board = addPart(board, { kind: "motor" }, ["j58", "j59"]);
    const spots = ["motor1", "servo1", "motor2"].map((id) => bodySpot(board, id));
    expect(spots.map(({ z, turn }) => [z, turn])).toEqual([[-58, 0], [-58, 0], [-58, 0]]);
    expect(spots[0].x).toBeCloseTo(HOLES.get("j40")!.x, 9);
    expect(spots[1].x).toBeCloseTo(HOLES.get("j45")!.x + 44, 9);
    // Right behind each other, they lie just as far apart as they have to.
    const pair = addPart(addPart(emptyBoard(), { kind: "motor" }, ["j40", "j41"]), { kind: "motor" }, ["i40", "i41"]);
    expect(bodySpot(pair, "motor2").x).toBeCloseTo(HOLES.get("j40")!.x + 44, 9);
    // There is no room on the right for the third, so it goes to the far left.
    expect(spots[2].x).toBeCloseTo(HOLES.get("j58")!.x - 200, 9);
  });
});

describe("points and leads", () => {
  const board = put({ kind: "npn" }, "a45", addPart(addPart(emptyBoard(), { kind: "led", color: "red" }, ["a40", "a41"]), { kind: "resistor", ohms: 330 }));

  test("are found by the names that people use", () => {
    expect(["a25", " Top + 5 ", "GP15", "gnd", "3v3", "led1 long leg", "LED1 short", "led1.1", "r1 2", "q1 base", "q1.collector"].map((text) => findPoint(board, text)))
      .toEqual(["a25", "top+5", "pico.19", "pico.2", "pico.35", "led1.0", "led1.1", "led1.0", "r1.1", "q1.1", "q1.2"]);
    expect(["a25", "pico.19", "led1.0", "r1.1"].map((point) => describePoint(board, point))).toEqual(["a25", "GP15", "led1 long leg", "r1 second leg"]);
    expect(() => findPoint(board, "led1 middle")).toThrow('The red LED has no leg "middle". Its legs are: long leg, short leg.');
    expect(() => findPoint(board, "led1 0")).toThrow("has no leg");
    expect(() => findPoint(board, "led1 3")).toThrow("has no leg");
    expect(() => findPoint(board, "led9 1")).toThrow('There is no metal called "led9 1"');
    expect(() => findPoint(board, "z9")).toThrow("There is no metal");
  });

  test("a lead touches a point, moves, and is taken away, also with the part that it is on", () => {
    let made = moveLead(moveLead(board, "meter.red", "led1.0"), "scope.1", "a25");
    expect(made.leads).toEqual({ "meter.red": "led1.0", "scope.1": "a25" });
    made = moveLead(made, "scope.1", "pico.0");
    expect(moveLead(made, "meter.red", null).leads).toEqual({ "scope.1": "pico.0" });
    expect(remove(made, "led1").leads).toEqual({ "scope.1": "pico.0" });
    expect(remove(made, "pico").leads).toEqual(made.leads);
    expect(remove(made, "r1").leads).toEqual(made.leads);
    for (const bad of ["zz", "led9.0", "led1.2", "led1", "led1.x", "led1.01"]) expect(() => moveLead(board, "meter.red", bad)).toThrow(`There is no metal called "${bad}".`);
    expect(LEADS).toHaveLength(16);
  });
});

test("a knob and a lean are set within their limits, and nothing else is changed", () => {
  const board = put({ kind: "accelerometer", tilt: [0, 0] }, "a40", addPart(emptyBoard(), { kind: "pot", set: 0.5 }));
  expect(adjust(board, "pot1", { set: 0.25 }).parts[1]).toEqual({ ...board.parts[1], set: 0.25 });
  expect(adjust(board, "pot1", { set: 2 })).toEqual(board);
  expect(adjust(board, "accel1", { tilt: [3, -4] }).parts[2]).toEqual({ ...board.parts[2], tilt: [3, -4] });
  expect(adjust(board, "nobody", { set: 0 })).toEqual(board);
});

test("a new part takes the place of a broken one", () => {
  const board = addPart(emptyBoard(), { kind: "led", color: "red" }, ["a40", "a41"]);
  const hurt: Board = { ...board, parts: [{ ...board.parts[0], dead: [14] }, { ...board.parts[1], broken: "it burnt" }] };
  expect(replacePart(hurt, "led1").parts).toEqual([hurt.parts[0], board.parts[1]]);
  expect(replacePart(hurt, "pico").parts).toEqual([board.parts[0], hurt.parts[1]]);
});

describe("a saved bench", () => {
  const made: Board = {
    ...addPart(emptyBoard(), { kind: "led", color: "red" }, ["a40", "a41"]),
    leads: { "meter.red": "led1.0", "supply.plus": "top+1" }, meter: "ohms", supply: { volts: 12, amps: 1, on: true }, room: { lux: 50, celsius: 30 },
  };
  made.parts[1] = { ...made.parts[1], broken: "it burnt" };
  made.parts[0] = { ...made.parts[0], dead: [0, 29] };

  test("comes back with its instruments, its room and its damage", () => {
    expect(readBoard(JSON.parse(JSON.stringify(made)))).toEqual(made);
    expect(emptyBoard()).toMatchObject({ leads: {}, meter: "off", supply: { volts: 5, amps: 0.5, on: false }, room: { lux: 300, celsius: 21 } });
  });

  test("keeps settings within their ranges and drops what makes no sense", () => {
    const read = (change: object) => readBoard({ ...made, ...change });
    expect(read({ supply: { volts: 30, amps: 3, on: 1 } }).supply).toEqual({ volts: 30, amps: 3, on: false });
    expect(read({ supply: { volts: 0, amps: 0, on: true } }).supply).toEqual({ volts: 0, amps: 0, on: true });
    expect(read({ supply: { volts: 31, amps: 4 } }).supply).toEqual({ volts: 5, amps: 0.5, on: false });
    expect(read({ supply: { volts: -1, amps: "1" } }).supply).toEqual({ volts: 5, amps: 0.5, on: false });
    expect(read({ room: { lux: 2000, celsius: 50 } }).room).toEqual({ lux: 2000, celsius: 50 });
    expect(read({ room: { lux: 2001, celsius: 51 } }).room).toEqual({ lux: 300, celsius: 21 });
    expect(read({ room: { lux: 0, celsius: 0 } }).room).toEqual({ lux: 0, celsius: 0 });
    expect(read({ meter: "watts", supply: null, room: 5 })).toMatchObject({ meter: "off", supply: { volts: 5 }, room: { lux: 300 } });
    expect(read({ leads: { "meter.red": "led7.0", "meter.black": "a1", "scope.9": "a1", "scope.1": 4 } }).leads).toEqual({ "meter.black": "a1" });
    const dead = (pins: unknown) => readBoard({ ...made, parts: [{ kind: "pico", dead: pins }] }).parts[0].dead;
    expect(dead([0, 29, 30, -1, 1.5, "3"])).toEqual([0, 29]);
    expect(dead([14])).toEqual([14]);
    expect([dead([]), dead(7), dead(undefined)]).toEqual([undefined, undefined, undefined]);
    expect(readBoard({ parts: [{ ...made.parts[1], broken: 5 }] }).parts[1]).not.toHaveProperty("broken");
  });
});
