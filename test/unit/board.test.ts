import { describe, expect, test } from "vitest";
import {
  E12, HOLES, PICO_PINS, addPart, addWire, describe as nameOf, emptyBoard, findHole, footprint, formatOhms, holeNear, holesAt, moveEnd, movePart, readBoard, remove, taken, turnPart, turned, type Board, type Hole,
} from "../../src/circuit/board.ts";

const R = { kind: "resistor", ohms: 330 } as const;
const LED = { kind: "led", color: "red" } as const;
const BUTTON = { kind: "button" } as const;
const at = (board: Board, id: string) => board.parts.find((part) => part.id === id)!.at;

test("the breadboard has 830 holes on a 2.54 mm grid, joined in strips of five and rails of fifty", () => {
  expect(HOLES.size).toBe(830);
  const sizes = new Map<string, number>();
  for (const { strip } of HOLES.values()) sizes.set(strip, (sizes.get(strip) ?? 0) + 1);
  expect(sizes.size).toBe(130);
  expect([...sizes.values()].filter((n) => n === 5)).toHaveLength(126);
  expect([...sizes.values()].filter((n) => n === 50)).toHaveLength(4);
  expect(HOLES.get("e1")!.strip).toBe(HOLES.get("a1")!.strip);
  expect(HOLES.get("f1")!.strip).not.toBe(HOLES.get("e1")!.strip);
  expect(HOLES.get("a32")).toMatchObject({ x: 0, z: expect.closeTo(13.97) });
  expect(HOLES.get("e10")!.z - HOLES.get("f10")!.z).toBeCloseTo(7.62);
  expect(HOLES.get("a11")!.x - HOLES.get("a10")!.x).toBeCloseTo(2.54);
  // Rail groups of five, then a gap, from row 3 to row 61.
  expect(HOLES.get("top+1")!.x).toBeCloseTo(HOLES.get("a3")!.x);
  expect(HOLES.get("top+6")!.x - HOLES.get("top+5")!.x).toBeCloseTo(5.08);
  expect(HOLES.get("bottom-50")!.x).toBeCloseTo(HOLES.get("a61")!.x);
});

test("the Pico sits across the trench with pin 1 at row 1, and covers the holes below it", () => {
  const board = emptyBoard();
  const holes = at(board, "pico") as Hole[];
  const pin = (name: string) => holes[PICO_PINS.indexOf(name)];
  expect([pin("GP0"), pin("GP15"), pin("GP16"), pin("VBUS"), pin("3V3")]).toEqual(["c1", "c20", "h20", "h1", "h5"]);
  const used = taken(board);
  expect(used.size).toBe(120);
  expect(["c1", "d5", "g20", "h7"].every((hole) => used.get(hole) === "pico")).toBe(true);
  expect(["b1", "i20", "c21", "g21"].some((hole) => used.has(hole))).toBe(false);
});

test("the E12 series runs from 10 ohm to 1 megohm", () => {
  expect(E12).toHaveLength(61);
  expect([E12[0], E12[12], E12[59], E12[60]]).toEqual([10, 100, 820000, 1e6]);
  expect(E12).toContain(4700);
  expect([10, 330, 1000, 4700, 820000, 1e6].map(formatOhms)).toEqual(["10 Ω", "330 Ω", "1 kΩ", "4.7 kΩ", "820 kΩ", "1 MΩ"]);
});

test("finds the hole near a point", () => {
  const { x, z } = HOLES.get("c30")!;
  expect(holeNear(x + 0.9, z - 0.9, 1.8)).toBe("c30");
  expect(holeNear(x + 1.2, z + 1.2, 1.5)).toBeNull();
  expect(holeNear(x, z, 0)).toBe("c30");
  expect(holeNear(0, 0, 5)).toBeNull();
  expect(holeNear(500, 0, 5)).toBeNull();
});

test("turns anticlockwise by quarters", () => {
  const close = (p: { x: number; z: number }) => [Math.round(p.x) + 0, Math.round(p.z) + 0];
  expect([0, 1, 2, 3, 4].map((n) => close(turned({ x: 2, z: 1 }, n)))).toEqual([[2, 1], [1, -2], [-2, -1], [-1, 2], [2, 1]]);
});

test("a footprint meets the holes it is made for", () => {
  expect(holesAt(R, "e25")).toEqual(["e25", "e29"]);
  expect(holesAt(LED, "e25", 1)).toBeNull();
  expect(holesAt(LED, "d25", 1)).toEqual(["d25", "e25"]);
  expect(holesAt(BUTTON, "e30")).toEqual(["e30", "f30", "e32", "f32"]);
  expect(holesAt(BUTTON, "a30")).toEqual(["a30", "d30", "a32", "d32"]);
  expect(holesAt(BUTTON, "c30")).toBeNull();
  expect(holesAt(R, "e62")).toBeNull();
  expect(holesAt(R, "z1")).toBeNull();
  expect(footprint(BUTTON)).toHaveLength(4);
});

describe("changes", () => {
  test("parts and wires get their own names and are taken off again", () => {
    let board = addPart(addPart(emptyBoard(), R, ["e25", "e29"]), R, ["d25", "d29"]);
    board = addWire(board, "blue", ["a25", "a40"]);
    expect(board.parts.map((part) => part.id)).toEqual(["pico", "r1", "r2"]);
    expect(taken(board).get("a40")).toBe("wire1");
    expect(taken(board).get("e29")).toBe("r1");
    board = addPart(remove(board, "r1"), LED, ["e29", "e30"]);
    expect(addPart(board, R).parts.map((part) => part.id)).toEqual(["pico", "r2", "led1", "r1"]);
    expect(remove(board, "wire1").wires).toEqual([]);
    expect(remove(board, "pico")).toEqual(board);
    expect([...board.parts, ...board.wires].map(nameOf)).toEqual(["Pico", "330 Ω resistor r2", "red LED led1", "blue wire wire1"]);
    expect(nameOf({ ...BUTTON, id: "button1", at: [] })).toBe("button button1");
  });

  test("what does not fit is refused with a reason", () => {
    const board = addPart(emptyBoard(), R, ["e25", "e29"]);
    expect(() => addPart(board, LED, ["e29", "e30"])).toThrow("Hole e29 is taken by r1.");
    expect(() => addPart(board, LED, ["d1", "a30"])).toThrow("Hole d1 is taken by pico.");
    expect(() => addPart(board, LED, ["a30", "a30"])).toThrow("Two legs cannot share hole a30.");
    expect(() => addPart(board, LED, ["a30", "a99"])).toThrow('There is no hole "a99".');
    expect(() => addPart(board, LED, ["a30", "a35"])).toThrow("The legs do not reach from a30 to a35.");
    expect(addPart(board, LED, ["a30", "a34"]).parts).toHaveLength(3);
    expect(() => addPart(board, R, ["a30", "a46"])).toThrow("do not reach");
    expect(addPart(board, R, ["a30", "a45"]).parts).toHaveLength(3);
    expect(() => addPart(board, BUTTON, ["a30", "a31", "a32", "a33"])).toThrow("across the trench");
    expect(addPart(board, BUTTON, ["f32", "e32", "f30", "e30"]).parts).toHaveLength(3);
    expect(() => addWire(board, "red", ["e25", "a40"])).toThrow("taken by r1");
    expect(() => addWire(board, "red", ["a1", "zz"])).toThrow('There is no hole "zz".');
  });

  test("a wire is the shortest that hangs loosely, and cannot be pulled further than it reaches", () => {
    const length = (a: Hole, b: Hole) => addWire(emptyBoard(), "red", [a, b]).wires[0].length;
    expect([length("a30", "a31"), length("a30", "a40"), length("a30", "a45"), length("a21", "a62"), length("a1", "j63")]).toEqual([50, 50, 75, 150, 200]);
    const board = addWire(emptyBoard(), "red", ["a30", "a31"]);
    expect(moveEnd(board, "wire1", 1, { hole: "a47" }).wires[0].ends).toEqual([{ hole: "a30" }, { hole: "a47" }]);
    expect(() => moveEnd(board, "wire1", 1, { hole: "a48" })).toThrow("The wire is too short to reach from a30 to a48.");
    expect(moveEnd(board, "wire1", 0, { x: 1, z: 2 }).wires[0].ends).toEqual([{ x: 1, z: 2 }, { hole: "a31" }]);
    expect(moveEnd(board, "wire1", 1, { hole: "a31" })).toEqual(board);
  });

  test("new parts lie side by side on the mat", () => {
    let board = emptyBoard();
    for (let i = 0; i < 11; i++) board = addPart(board, LED);
    board = addWire(board, "white");
    const spots = board.parts.slice(1).map((part) => part.at as { x: number; z: number });
    const { ends } = board.wires[0];
    for (const [i, a] of spots.entries()) {
      expect(a.z).toBeGreaterThan(35);
      expect(Math.abs(a.x)).toBeLessThan(70);
      for (const b of [...spots.slice(i + 1), ends[0] as { x: number; z: number }]) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(11);
    }
    const [a, b] = ends as { x: number; z: number }[];
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(122, 0);
    expect(Math.abs(b.x)).toBeLessThan(90);
  });

  test("a part moves to other holes or the mat, but not onto another", () => {
    const board = addPart(addPart(emptyBoard(), R, ["e25", "e29"]), LED, ["e30", "e31"]);
    expect(at(movePart(board, "r1", ["e26", "d29"]), "r1")).toEqual(["e26", "d29"]);
    expect(at(movePart(board, "r1", { x: 5, z: 50, turn: 1 }), "r1")).toEqual({ x: 5, z: 50, turn: 1 });
    expect(() => movePart(board, "r1", ["e26", "e30"])).toThrow("taken by led1");
  });

  test("a part turns until its legs meet free holes", () => {
    const lying = addPart(emptyBoard(), R);
    expect(at(turnPart(lying, "r1"), "r1")).toMatchObject({ turn: 1 });
    let four = lying;
    for (let i = 0; i < 4; i++) four = turnPart(four, "r1");
    expect(four).toEqual(lying);
    expect(at(turnPart(addPart(emptyBoard(), LED, ["d30", "d31"]), "led1"), "led1")).toEqual(["d30", "e30"]);
    expect(at(turnPart(addPart(emptyBoard(), LED, ["e30", "e31"]), "led1"), "led1")).toEqual(["e30", "e29"]);
    const jammed = addPart(addPart(addPart(emptyBoard(), LED, ["e30", "e31"]), LED, ["e29", "d29"]), LED, ["d30", "c30"]);
    expect(() => turnPart(jammed, "led1")).toThrow("There is no room to turn it here.");
  });
});

test("understands holes and the names of the Pico's pins", () => {
  const board = emptyBoard();
  expect([" E25 ", "top + 5", "Bottom-50"].map((text) => findHole(board, text))).toEqual(["e25", "top+5", "bottom-50"]);
  expect(["GP15", "gp0", "3v3", "GND"].map((text) => findHole(board, text))).toEqual(["a20", "a1", "i5", "a3"]);
  expect(() => findHole(board, "k5")).toThrow('There is no hole "k5"');
  const full = addWire(emptyBoard(), "red", ["a20", "b20"]);
  expect(() => findHole(full, "GP15")).toThrow("The row of GP15 is full.");
  expect(findHole(addWire(board, "red", ["a3", "b3"]), "GND")).toBe("a8");
});

describe("a saved board", () => {
  const board = () => {
    let made = addPart(emptyBoard(), R, ["e25", "e29"]);
    made = addPart(addPart(made, LED), BUTTON, ["e40", "f40", "e42", "f42"]);
    return addWire(addWire(made, "green", ["a25", "a20"]), "grey");
  };

  test("comes back as it was", () => {
    expect(readBoard(JSON.parse(JSON.stringify(board())))).toEqual(board());
    expect(readBoard(undefined)).toEqual(emptyBoard());
    expect(readBoard({ parts: "x", wires: 5 })).toEqual(emptyBoard());
  });

  test("loses only what makes no sense", () => {
    const { parts, wires } = board();
    const spot = { x: 1, z: 50, turn: 0 };
    const bad = [
      null, 5, { kind: "relay", id: "k1", at: spot }, { ...R, ohms: 331, id: "r9", at: spot }, { ...LED, color: "pink", id: "led9", at: spot }, { ...R, id: "r9", at: ["e50"] }, { ...R, id: "r9", at: ["e50", "z9"] },
      { ...R, id: "r9", at: { x: 1, z: 2 } }, { ...R, id: "r9", at: { x: NaN, z: 2, turn: 0 } }, { ...R, id: "r9", at: { x: 1, z: null, turn: 0 } }, { ...R, id: "r9" }, { ...R, id: "r1", at: spot }, { ...R, id: 7, at: spot }, { ...R, id: "r9", at: ["e25", "e50"] },
    ];
    const badWires = [
      null, { ...wires[0], id: "w", color: "pink" }, { ...wires[0], id: "w", length: 33 }, { ...wires[1], id: "w", ends: [{ x: 1, z: 2 }] }, { ...wires[1], id: "w", ends: [{ x: 1, z: 2 }, { x: 1 }] }, { ...wires[1], id: "w", ends: [{ x: "1", z: 2 }, { x: 1, z: 2 }] },
      { ...wires[0], id: "w" }, { ...wires[1] }, { ...wires[0], id: "w", ends: [{ hole: "a21" }, { hole: "zz" }] },
    ];
    const read = readBoard({ parts: [...parts, ...bad], wires: [...wires, ...badWires] });
    expect(read).toEqual(board());
  });
});
