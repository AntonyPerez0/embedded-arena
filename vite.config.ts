import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  test: {
    projects: [
      // Fast and pure: circuit, physics, content and state logic. The factory plants bugs in src/ and runs this one.
      { test: { name: "unit", include: ["test/unit/**/*.test.ts"] } },
      // Compiles real firmware and runs it on the emulated board.
      { test: { name: "firmware", include: ["test/firmware/**/*.test.ts"], testTimeout: 120_000, hookTimeout: 120_000 } },
    ],
  },
});
