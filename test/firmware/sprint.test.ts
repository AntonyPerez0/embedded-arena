// The code that the learner reviews in Sprint, and its repaired form, are programs that the shipped compiler accepts.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { repaired } from "../../src/content/drills.ts";
import { readSprintProject } from "../../src/content/sprint.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { bench, build, print } from "./help.ts";

const { sprints } = readSprintProject(parse(readFileSync("content/sprint/project.yaml", "utf8")));

const HEAD = `#include "pico/stdlib.h"
#include "hardware/i2c.h"
#include "hardware/watchdog.h"
#define BUZZER 15
void setup_sensor(void) {}
void measure(void) {}
void store(void) {}
`;
/** What makes a whole program of a review that has no main of its own. */
const REST: Record<string, string> = {
  "read-sensor": "int main(void) { float celsius; return read_celsius(&celsius); }",
  alarm: "int main(void) { gpio_set_irq_enabled_with_callback(14, GPIO_IRQ_EDGE_FALL, true, on_button); sound_alarm(); }",
  watchdog: "",
};

test.each(sprints.flatMap(({ stories }) => stories).filter(({ review }) => review))("the review of $id compiles, before and after the repair", ({ id, review }) => {
  for (const code of [review!.code, repaired(review!)]) expect(build(`${HEAD}${code}\n${REST[id]}\n`).length).toBeGreaterThan(0);
});

test("the review of read-sensor names what the sensor sends at -1 °C, and what the box shows before the repair", () => {
  const review = sprints[0].stories.find(({ id }) => id === "read-sensor")!.review!;
  const board = bench([[{ kind: "thermometer" }, ["a40", "a41", "a42", "a43"]]], [["3V3", "b40"], ["GND", "b41"], ["GP5", "b42"], ["GP4", "b43"]]);
  const cold = { ...board, room: { ...board.room, celsius: -1 } };
  const shown = (code: string) => print(new Simulation(cold), `#include <stdio.h>
${HEAD}${code}
int main(void) {
    stdio_init_all();
    i2c_init(i2c0, 100000);
    for (int pin = 4; pin <= 5; pin++) {
        gpio_set_function(pin, GPIO_FUNC_I2C);
        gpio_pull_up(pin);
    }
    sleep_ms(2);
    uint8_t reg = 0, raw[2];
    i2c_write_blocking(i2c0, 0x48, &reg, 1, true);
    i2c_read_blocking(i2c0, 0x48, raw, 2, false);
    float celsius;
    if (read_celsius(&celsius)) printf("0x%X %.1f\\n", (raw[0] << 8 | raw[1]) >> 4, celsius);
    while (true) tight_loop_contents();
}
`, 12);
  expect(shown(review.code)).toBe("0xFF0 255.0\n");
  expect(shown(repaired(review))).toBe("0xFF0 -1.0\n");
  expect(review.why).toContain("At -1 °C the raw value is 0xFF0, and the box would show 255.0 °C.");
});
