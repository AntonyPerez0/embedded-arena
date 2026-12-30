// The code that the learner reviews in Sprint, and its repaired form, are programs that the shipped compiler accepts.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { repaired } from "../../src/content/drills.ts";
import { readSprintProject } from "../../src/content/sprint.ts";
import { build } from "./help.ts";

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
