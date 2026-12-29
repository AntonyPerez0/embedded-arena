import { describe, expect, test } from "vitest";
import { Adxl345 } from "../../src/devices/adxl345.ts";
import { Servo } from "../../src/devices/servo.ts";
import { Ssd1306 } from "../../src/devices/ssd1306.ts";
import { Tmp102 } from "../../src/devices/tmp102.ts";
import { Tone } from "../../src/devices/tone.ts";

describe("SSD1306", () => {
  const display = (...orders: number[]) => {
    const made = new Ssd1306();
    const send = (control: number, bytes: number[]) => {
      made.start();
      made.write(control);
      bytes.forEach((byte) => made.write(byte));
    };
    send(0, [0x8d, 0x14, 0xa1, 0xc8, 0xaf, ...orders]);
    return { made, data: (...bytes: number[]) => send(0x40, bytes), order: (...bytes: number[]) => send(0, bytes) };
  };
  const lit = (pixels: Uint8Array | null) => [...(pixels ?? [])].flatMap((byte, i) => (byte ? [[i % 128, i >> 7, byte]] : []));

  test("is dark until it is on and its pump runs", () => {
    const made = new Ssd1306();
    expect(made.picture()).toBeNull();
    made.start();
    [0, 0xaf].forEach((byte) => made.write(byte));
    expect(made.picture()).toBeNull();
    expect(display().made.picture()).not.toBeNull();
    const { made: off, order } = display();
    order(0xae);
    expect(off.picture()).toBeNull();
  });

  test("fills its memory in each addressing mode, within the window that was set", () => {
    const { made, data, order } = display(0x20, 0, 0x21, 126, 127, 0x22, 1, 2);
    data(1, 2, 3, 4, 5);
    expect(lit(made.picture())).toEqual([[126, 1, 5], [127, 1, 2], [126, 2, 3], [127, 2, 4]]);
    order(0x20, 1, 0x21, 0, 1, 0x22, 0, 1);
    data(6, 7, 8);
    expect([made.memory[0], made.memory[128], made.memory[1]]).toEqual([6, 7, 8]);
    order(0x20, 2, 0xb5, 0x0f, 0x17);
    data(9, 10);
    expect([made.memory[5 * 128 + 127], made.memory[5 * 128]]).toEqual([9, 10]);
  });

  test("turns, scrolls and inverts what it shows, not what it remembers", () => {
    const { made, data, order } = display(0x20, 0);
    data(1);
    order(0xa0, 0xc0);
    expect(lit(made.picture())).toEqual([[127, 7, 0x80]]);
    order(0xa1, 0xc8, 0x40 | 1);
    expect(lit(made.picture())).toEqual([[0, 7, 0x80]]);
    order(0x40, 0xa7);
    expect(made.picture()![0]).toBe(0xfe);
    order(0xa6, 0xa5);
    expect(made.picture()!.every((byte) => byte === 255)).toBe(true);
    order(0xa4);
    expect(lit(made.picture())).toEqual([[0, 0, 1]]);
    expect(made.version).toBeGreaterThan(5);
  });
});

test("a TMP102 gives sixteenths of a degree, below zero too, and nothing new while it sleeps", () => {
  const chip = new Tmp102();
  const read = (celsius: number) => {
    chip.celsius = celsius;
    chip.convert();
    chip.start();
    chip.write(0);
    chip.start();
    return [chip.read(), chip.read()];
  };
  expect(read(25.0625)).toEqual([0x19, 0x10]);
  expect(read(-25)).toEqual([0xe7, 0]);
  chip.start();
  [1, 0x61, 0xa0].forEach((byte) => chip.write(byte));
  expect(read(50)).toEqual([0xe7, 0]);
});

test("an ADXL345 has its name, sleeps until it is told to measure, and follows its range", () => {
  const chip = new Adxl345();
  const talk = (...bytes: number[]) => {
    chip.select();
    return bytes.map((byte) => chip.transfer(byte));
  };
  const z = () => {
    const [, low, high] = talk(0xc0 | 0x36, 0, 0);
    return ((low | (high << 8)) << 16) >> 16;
  };
  expect(talk(0x80, 0)[1]).toBe(0xe5);
  expect(z()).toBe(0);
  talk(0x2d, 8);
  expect(z()).toBe(256);
  chip.g = [0, 0, -3];
  expect(z()).toBe(-512);
  talk(0x31, 1);
  expect(z()).toBe(-384);
  talk(0x31, 0x09);
  expect(z()).toBe(-768);
  talk(0x31, 0x04);
  chip.g = [0, 0, 1];
  expect(z()).toBe(256 << 6);
  // A register that can only be read keeps its value.
  talk(0x00, 1);
  expect(talk(0x80, 0)[1]).toBe(0xe5);
});

test("a servo follows its pulses only with enough voltage, and holds still without them", () => {
  const servo = new Servo();
  const run = (width: number, volts: number, from: number, ms: number) => {
    for (let t = from; t < from + ms; t++) {
      if ((t - from) % 20 === 0) {
        servo.signal(3.3, t);
        servo.signal(0, t + width);
      }
      servo.advance(volts, t + 1, 1);
    }
  };
  run(0.5, 3.3, 0, 200);
  expect(servo.angle).toBe(90);
  run(0.5, 4.8, 200, 100);
  expect(servo.angle).toBeGreaterThan(28);
  expect(servo.angle).toBeLessThan(33);
  run(0.5, 4.8, 300, 200);
  expect(servo.angle).toBeLessThan(0.6);
  run(1.45, 4.8, 500, 300);
  expect(servo.angle).toBeCloseTo(90, 0);
  // A pulse that no servo knows changes nothing.
  run(5, 4.8, 800, 100);
  expect(servo.angle).toBeCloseTo(90, 0);
});

test("a tone is the rate at which its voltage rises, and ends with it", () => {
  const tone = new Tone();
  for (let i = 0; i < 20; i++) {
    tone.signal(3.3, i * 2.5);
    tone.signal(0, i * 2.5 + 1);
  }
  expect(tone.hertz(48)).toBeCloseTo(400, 6);
  expect(tone.hertz(60)).toBe(0);
  const slow = new Tone();
  for (let i = 0; i < 5; i++) {
    slow.signal(3.3, i * 100);
    slow.signal(0, i * 100 + 50);
  }
  expect(slow.hertz(401)).toBe(0);
});
