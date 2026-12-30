# How it is built

Vite, React 19 and TypeScript in strict mode. three.js for the Bench, used directly. Styles are one design system in `src/styles.css`, made of tokens for a dark and a light theme: use its variables and classes before adding new ones.

## What is here

| Path | What it does |
|---|---|
| `vendor/toolchain/llvm.wasm.gz` | Clang, LLD, objdump, nm, size, readelf and symbolizer 22, with the ARM backend, as one WebAssembly program. Made by `toolchain/build-llvm.sh`, which takes hours: do not rebuild it. |
| `vendor/toolchain/sdk.tar.gz` | pico-sdk 2.2.0, FreeRTOS, newlib, libstdc++ and Clang's headers, made by `toolchain/build-sdk.sh`. `#include "FreeRTOS.h"`, `"hardware/pwm.h"` and so on just work, and everything is always linked. |
| `src/toolchain/build.ts` | `buildFirmware(toolchain, sources)` gives an ELF file with debug information and a flash image. With `debug` it leaves out the optimization, for the debugger. `uf2.ts` makes the file for a real Pico. `runTool` runs any of the tools above, such as `llvm-objdump -dl`. A build takes under a second for C. No DOM, so it works in a worker, in Node and in tests. |
| `src/emulator/pico.ts` | `Pico` runs an image on its own simulated clock. It wraps `rp2040js` and makes up for what it lacks: SysTick wakes a sleeping core, an access that the real chip refuses is a hard fault, the PIO machines run on the simulated clock (`pio.ts`), and a watchdog that runs out asks `Simulation` for a new chip. A debugger can halt it between two instructions. `pico.mcu` is the whole chip: `gpio`, `uart`, `i2c`, `spi`, `adc`, `pwm`, `core`. |
| `src/emulator/simulation.ts` | `Simulation` runs a board's circuit, the Pico and everything they move together on one clock, in steps of 1 ms. The pins drive the circuit and read it; `readings()` gives the LED currents, what motors, servos, buzzers and sensors do, the meter, the supply, and the faults in words. What gets too hot is destroyed: `onDamage` says what happened (`damage.ts`), and `replace` puts in a new part. |
| `src/emulator/tasks.ts` | Sees which FreeRTOS task has the core, by watching the kernel's own variable in RAM. The program needs no code for it. |
| `src/emulator/buses.ts` | I2C, SPI and UART as bits on the learner's wires. The emulator hands over whole bytes; this works out from the circuit how fast each line rises, whether the bits arrive, which chips hear them, and what a probe sees. A clock line that does not rise in time is taken as a missed bit: a real Pico would first stretch its clock a little. Only the hardware peripherals reach the chips. A bus that firmware toggles by hand, or with PIO, does not yet. A UART only sends: nothing on a wire reaches a receive pin. |
| `src/debugger/` | `debugger.ts` halts the program and says where it is and what it holds. `program.ts` gets functions, lines and instructions from `llvm-nm` and `llvm-objdump`. `dwarf.ts` reads variables and types from the ELF file, because the vendored LLVM has no dwarfdump. `unwind.ts` finds the callers from the machine code, because the SDK's functions have no debug information. `registers.ts` reads the peripheral registers, with names and bits from the SDK's own headers. No DOM. |
| `src/devices/` | The chips and moving parts as models of their own: SSD1306, TMP102, ADXL345, SG90, buzzer. |
| `src/instruments/` | What the instruments do with what was recorded (`trace.ts`): the scope's trigger and measurements, the analyzer's decoders, the meter's display. |
| `src/circuit/` | `catalog.ts` has every part with its legs, sizes and values: a new part starts there. `board.ts` is the board layout as data, with every rule about what fits where, and where the instruments' leads touch. `circuit.ts` turns it into an electrical network and names what carries too much. `solver.ts` solves it for one moment, and `transient.ts` moves it through time when a capacitor or a motor is on the board. Without one, a state that was solved before is recalled, so fast PWM costs little. `heat.ts` says how hot parts get and what they survive. |
| `content/*.yaml`, `content/projects/*.yaml` | The course, one file for each module, and the projects. A milestone starts with the solution of the one before, or with the learner's own work on it (`src/state/projects.ts`). A file with `language: cpp` is compiled as C++. `src/content/schema.ts` says what a file holds, and `layout.ts` how a bench is written, one line for each part or wire. A small plugin in `vite.config.ts` turns the files into modules. |
| `content/drills/*.yaml` | The drills of Deathmatch, one file for each kind. `src/content/drills.ts` says what a file holds and judges an answer, and `src/state/drills.ts` decides what comes next: lives, streaks and spaced review. Each drill carries its `proof`, and `test/firmware/drills.test.ts` runs it: the register's value is printed, a race or `volatile` bug fails with its line and not with its fix, and only the right resistor passes. `traces.json` holds the scope's screens as the emulator drew them. After a change, `npx vitest run --project firmware drills -u` records them again. |
| `content/sprint/project.yaml` | The simulated team of Sprint: people, stories, stand-ups, code to review, defects, improvements and lessons. `src/content/sprint.ts` says what it holds, and `src/state/sprint.ts` plays it. Only the learner's choices are saved. `replay` makes the board, the burndown and the log of consequences from them, without a clock or a random number, so the same choices always give the same sprints. |
| `content/office/*.yaml` | The lessons and tasks of the Office page, one file for each program and one for the spreadsheet in the page. `src/content/office.ts` says what a file holds. The starter files are in `public/office/`, made by `scripts/office-files.py`. |
| `src/office/` | Opens .xlsx, .docx and .pptx files in the browser: `zip.ts`, `xml.ts` and `package.ts` read the container, and `xlsx.ts`, `docx.ts` and `pptx.ts` make plain data from it. `formula.ts` is the formula engine of the spreadsheet in the page, and the graders use it to work out what a cell should show. `src/grader/office.ts` judges the data against a task. `test/office/real/` has files that Microsoft Office saved, and `test/office/solve.py` does every file task in LibreOffice and saves the results. After a change to a starter file, run it again. |
| `src/grader/` | Judges a challenge on a fresh `Simulation` by what the hardware does: LED currents over time, the console, the meter, the pulses and bytes on a wire, voltages, and what motors, servos and buzzers do, and which FreeRTOS task had the core when. It never sees the program's text. |
| `src/physics/wire.ts` | A jumper wire as a flexible rod that collides with boxes, capsules and other wires, and comes to rest. The leads of motors, servos and instruments are the same rods, with other tips. |
| `src/bench/` | The 3D scene: `scene.ts` places the layout, draws only when something changed, and turns the pointer into changes of the layout. `parts.ts` and `parts/` draw the parts, `instruments.ts` the instruments, `studio.ts` the mat, the table and the light. `light.ts` adds soft occlusion and the glow of LEDs to three.js materials: pass each new material through `onBench`. |
| `src/worker/` | The worker that compiles and runs, its messages (`protocol.ts`), and the compiler's download and cache. |
| `src/components/Workbench.tsx`, `Connections.tsx`, `Instruments.tsx`, `DebugPanel.tsx` | The bench as the Bench page and each step of the course (`src/pages/Step.tsx`) show it, the connections panel that does everything without the 3D view, the front panels of the instruments, and the debugger's window. |
| `public/toolchain/` | Not in git. `scripts/copy-toolchain.mjs` fills it for the site at install. |
| `public/bench/` | The studio light (HDR) and wood textures, CC0 from Poly Haven. |
| `src/App.tsx` | The routes and the shell. `src/state/store.ts` is the saved progress. |

The simulated board runs at 24 MHz, not the Pico's usual 125, so that a browser can keep up with real time. `clock_get_hz(clk_sys)` tells the truth about it.

## Rules

- **Layers.** `src/circuit`, `src/physics`, `src/devices`, `src/instruments`, `src/debugger`, `src/emulator`, `src/toolchain`, `src/office`, `src/grader` and `src/content` are plain TypeScript with no DOM, React or three.js, so tests can run them fast in Node. `src/bench` draws what they compute and passes input to them. React pages are outside that.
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
| `npm run build && npm run test:e2e` | drives the built site in Chromium and runs axe; add a journey for each thing a learner can do. An argument picks journeys by name. Journeys that only use the panels open the Bench without WebGL, which is quicker and proves that the panels are enough |
| `npm run shot -- /bench out.png` | a picture of a page. **Look at it.** For anything visual, take pictures from several angles, compare them with the real object, and improve until they hold up. `--eval` can move the camera or press things first. On the Bench, `window.bench` does that: `--eval "bench.board({...}).then(() => bench.settle()).then(() => bench.light({led1: 0.004})).then(() => bench.camera([20,45,85], [0,12,3], 24))"`. Its methods are described in `src/pages/Bench.tsx` |

Playwright and Chromium are on the machine already. Never install them. WebGL there is drawn in software, so it is slow: judge how it looks, not its frame rate, and keep scene work in tests small.
