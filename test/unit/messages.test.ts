import { expect, test } from "vitest";
import { readMessages } from "../../src/toolchain/messages.ts";

test("finds errors and warnings at their lines, and leaves out the rest", () => {
  const text = [
    "main.c:2:12: error: use of undeclared identifier 'x'", "    2 |     return x;", "      |            ^", "main.c:1:5: warning: unused variable 'y' [-Wunused-variable]", "main.c:1:5: note: declared here",
    "main.c:1:10: fatal error: 'nope.h' file not found", "/sdk/include/a.h:7:1: error: broken", "2 errors generated.",
  ].join("\n");
  expect(readMessages(text, "main.c")).toEqual([
    { severity: "error", line: 2, column: 12, message: "use of undeclared identifier 'x'" },
    { severity: "warning", line: 1, column: 5, message: "unused variable 'y' [-Wunused-variable]" },
    { severity: "error", line: 1, column: 10, message: "'nope.h' file not found" },
    { severity: "error", line: 1, column: 1, message: "/sdk/include/a.h: broken" },
  ]);
});

test("finds the line that needed what the linker misses", () => {
  const text = "ld.lld: error: undefined symbol: foo\n>>> referenced by main.c:12\n>>>               main.c.o:(main)\nld.lld: error: undefined symbol: main\n>>> referenced by crt0.S:340 (/x)\n";
  expect(readMessages(text, "main.c")).toEqual([
    { severity: "error", line: 12, column: 1, message: "undefined symbol: foo" },
    { severity: "error", line: 1, column: 1, message: "undefined symbol: main" },
  ]);
});
