# How it is built

Vite, React 19 and TypeScript in strict mode. three.js for the Bench, used directly. Styles are one design system in `src/styles.css`, made of tokens for a dark and a light theme: use its variables and classes before adding new ones.

## What is here

| Path | What it does |
|---|---|
| `vendor/toolchain/llvm.wasm.gz` | Clang, LLD, objdump, nm, size, readelf, symbolizer and dwarfdump 22, with the ARM backend, as one WebAssembly program. Made by `toolchain/build-llvm.sh`, which takes hours: do not rebuild it. |
| `vendor/toolchain/sdk.tar.gz` | pico-sdk 2.2.0, FreeRTOS, newlib, libstdc++ and Clang's headers, made by `toolchain/build-sdk.sh`. `#include "FreeRTOS.h"`, `"hardware/pwm.h"` and so on just work, and everything is always linked. |
| `src/toolchain/build.ts` | `buildFirmware(toolchain, sources)` gives an ELF file with debug information and a flash image. `runTool` runs any of the tools above, such as `llvm-objdump -dl` or `llvm-dwarfdump --debug-line` for the debugger. A build takes under a second for C. No DOM, so it works in a worker, in Node and in tests. |
| `src/emulator/pico.ts` | `Pico` runs an image on its own simulated clock. It wraps `rp2040js` and works around one of its bugs. `pico.mcu` is the whole chip: `gpio`, `uart`, `i2c`, `spi`, `adc`, `pwm`, `core`. |
| `src/emulator/simulation.ts` | `Simulation` runs a board's circuit and the Pico together on one clock, in steps of 1 ms. The pins drive the circuit and read it; `readings()` gives the LED currents and the faults in words. |
| `src/circuit/` | `board.ts` is the board layout as data, with every rule about what fits where. `circuit.ts` turns it into an electrical network and names what carries too much. `solver.ts` solves it. A state that was solved before is recalled, so fast PWM costs little. |
| `src/physics/wire.ts` | A jumper wire as a flexible rod that collides with boxes and capsules and comes to rest. Wires do not collide with each other yet. |
| `src/bench/` | The 3D scene: `scene.ts` places the layout, draws only when something changed, and turns the pointer into changes of the layout. `light.ts` adds soft occlusion and the glow of LEDs to three.js materials: pass each new material through `onBench`. |
| `src/worker/` | The worker that compiles and runs, its messages (`protocol.ts`), and the compiler's download and cache. |
| `src/pages/Bench.tsx`, `src/components/Connections.tsx` | The page, and the connections panel that does everything without the 3D view. |
| `public/toolchain/` | Not in git. `scripts/copy-toolchain.mjs` fills it for the site at install. |
| `public/bench/` | The studio light (HDR) and wood textures, CC0 from Poly Haven. |
| `src/App.tsx` | The routes and the shell. `src/state/store.ts` is the saved progress. |

The simulated board runs at 24 MHz, not the Pico's usual 125, so that a browser can keep up with real time. `clock_get_hz(clk_sys)` tells the truth about it.

## Rules

- **Layers.** `src/circuit`, `src/physics`, `src/emulator`, `src/toolchain`, `src/grader` and `src/content` are plain TypeScript with no DOM, React or three.js, so tests can run them fast in Node. `src/bench` draws what they compute and passes input to them. React pages are outside that.
- **One source of truth.** A board layout is data: parts, their positions, and wires between holes. The 3D view, the connections panel, the circuit solver, the grader and saved files all read and write that same data.
- **The simulation has one clock.** The emulator and the circuit advance together in simulated time. Rendering reads the latest state. A slow frame never changes the result, and the same inputs always give the same outputs.
- **Compiling and emulating happen in a worker**, never on the page's own thread.
- **Content is data** in `content/`, checked by a schema and by the solutions-pass, starters-fail check. Adding a module means adding a file.
- Draw what a part is with geometry and materials made in code, plus generated textures for print such as silkscreen. Small CC0 textures from Poly Haven or ambientCG may be added if they earn their size, and go in `THIRD_PARTY_NOTICES.md`.
- Add a dependency only when it saves a lot of work, is maintained, and has an MIT, BSD, ISC or Apache licence.

## Commands

| Command | Use |
|---|---|
| `npm run typecheck`, `npm run test:unit`, `npm run test:firmware` | the fast checks; `test:unit` must stay under 20 seconds |
| `npm run build && npm run test:e2e` | drives the built site in Chromium and runs axe; add a journey for each thing a learner can do. An argument picks journeys by name |
| `npm run shot -- /bench out.png` | a picture of a page. **Look at it.** For anything visual, take pictures from several angles, compare them with the real object, and improve until they hold up. `--eval` can move the camera or press things first. On the Bench, `window.bench` does that: `--eval "bench.board({...}).then(() => bench.settle()).then(() => bench.light({led1: 0.004})).then(() => bench.camera([20,45,85], [0,12,3], 24))"`. Its methods are described in `src/pages/Bench.tsx` |

Playwright and Chromium are on the machine already. Never install them. WebGL there is drawn in software, so it is slow: judge how it looks, not its frame rate, and keep scene work in tests small.
