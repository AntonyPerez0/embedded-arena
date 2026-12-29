import { expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTar } from "../../src/toolchain/tar.ts";

test("reads every file of an archive, long paths included", () => {
  const dir = mkdtempSync(join(tmpdir(), "tar-"));
  try {
    const long = join("a".repeat(90), "b".repeat(90));
    mkdirSync(join(dir, long), { recursive: true });
    writeFileSync(join(dir, long, "deep.h"), "deep");
    writeFileSync(join(dir, "empty.h"), "");
    writeFileSync(join(dir, "block.h"), "x".repeat(512));
    writeFileSync(join(dir, "more.h"), "y".repeat(513));
    for (const format of ["ustar", "gnu", "pax"]) {
      const files = readTar(execFileSync("tar", [`--format=${format}`, "-C", dir, "-cf", "-", "."]));
      const text = Object.fromEntries([...files].map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]));
      expect(text).toEqual({ [`${long}/deep.h`]: "deep", "empty.h": "", "block.h": "x".repeat(512), "more.h": "y".repeat(513) });
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
