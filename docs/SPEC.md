# What Embedded Arena is

A free learning site that takes someone who knows little or no C to being ready for an entry-level embedded or real-time software job. It is a sibling of [C/C++ Arena](https://cpparena.com): same look, same "write real code, get it checked at once" approach. The difference is the bench. Learners wire a circuit with their hands, write firmware in C or C++, flash it, and watch and measure what happens.

It trains for job ads that ask for:

| The ad says | Where the site teaches it |
|---|---|
| Real-time development environments and languages (C, C++) | Course, Projects, the debugger, the FreeRTOS modules |
| Embedded software and hardware | The Bench: circuits, instruments, buses, datasheets, faults |
| Agile methodology | Sprint: a team simulation with a backlog, stand-ups, reviews and retrospectives |
| Microsoft Office applications | Office: real .xlsx, .docx and .pptx files made in the learner's own Office and graded in the browser |

There is no server and no account. Everything runs in the browser, and progress stays there. It is a static site.

## What is real

This is the promise of the site. Do not fake any of it, and do not claim more than it does.

- **The compiler.** Clang and LLD 22 build the learner's source into Cortex-M0+ machine code, in the browser, against the real pico-sdk 2.2 and the real FreeRTOS kernel.
- **The processor.** An emulator runs that image instruction by instruction: registers, NVIC, SysTick, timers, PWM, ADC, UART, I2C, SPI, PIO.
- **The circuit.** Every wire and part belongs to one electrical network that is solved for voltage and current. The firmware's pins drive it and read it. Nothing on screen is scripted: an LED is bright because of the current through it.
- **The same code runs on a real Raspberry Pi Pico.** A learner can download a UF2 file and copy it to a 4-dollar board.

## The Bench

The Bench is the heart of the product. It is a 3D scene drawn with three.js, and it must pass for a product photo of a real workbench, both still and moving.

### How it must look

- Physically based materials, image-based light (`public/bench/studio.hdr`), a key light with soft shadows, contact shadows, filmic tone mapping and antialiasing. A dark wood table (`public/bench/wood_*.jpg`) with a blue or grey ESD mat on it.
- True dimensions in millimetres, from datasheets. Holes at 2.54 mm. A Pico is 51 x 21 mm with 40 castellated pads, a QFN chip, a micro-USB shell, the BOOTSEL button, gold pads and white silkscreen with every pin's name. An 830-point breadboard has its red and blue rail lines, row numbers and column letters, the centre trench, and dark square holes with metal contacts inside. A 5 mm LED has its flange, flat side, clear epoxy lens and the lead frame inside. Resistor bodies have a dog-bone shape and the correct colour bands for their value. Parts have bent tinned leads that go into the holes.
- Small imperfections: bevelled edges, surface roughness that varies, slightly different wire curves, fingerprints on screens. Nothing perfectly sharp, flat or uniform. No toy colours, no flat unlit shading, no emoji and no icons standing in for parts.
- A lit LED glows through its lens and throws coloured light on what is around it. Brightness follows the current, as the eye sees it, and PWM dims it smoothly.

### How it must behave

- **Wires** are simulated flexible rods: they have weight, stiffness and thickness, sag and swing, lie on the bench, collide with the board and the parts, and come to rest. A learner grabs an end, drags it, and sees the rest of the wire follow. A plug snaps into a hole with a short insertion movement and a click, and resists a little when pulled out. Wires never pass through the breadboard, never stretch like rubber and never jitter at rest.
- **Parts** are picked up, turned, tilted slightly by movement, and pushed into holes. Buttons travel and click. Knobs turn and have end stops. A motor's shaft speeds up and coasts down. A servo arm moves at its rated speed. A buzzer is heard, at the frequency that the pin makes.
- **Electricity** is a transient circuit solver with nonlinear parts. Buttons bounce for a few milliseconds. Capacitors charge along their curve. A motor without a flyback diode makes a voltage spike. A floating input reads noise. Long I2C lines without pull-ups fail.
- **Mistakes have consequences.** Too much current heats a part, and past its rating it fails the way the real one does: an LED flashes, darkens and goes open, with a wisp of smoke. 5 V on a pin damages that pin. A short makes the supply's current limit cut in. The site then explains what happened and hands over a new part.
- **Instruments** work like the real ones and have real controls: a multimeter with probes that the learner touches to any metal point, a two-channel oscilloscope with timebase, volts per division, trigger and cursors, an eight-channel logic analyzer that decodes UART, I2C and SPI, and a bench supply with a current limit.

### Numbers it must meet

- 3.3 V through 330 ohm and a red LED (about 1.9 V) gives 4 to 5 mA. An RC circuit's time constant is within 2 % of R x C. A divider is within 0.5 % of theory. These are tests.
- Firmware at 24 MHz keeps up with real time on an ordinary laptop. When it cannot, the page says how fast it is running. It never pretends.
- 60 frames a second on an ordinary laptop with a full breadboard and 20 wires. When nothing moves, nothing is drawn again. There is a quality setting, and the page picks a sensible one.
- Everything on the Bench can also be done without the 3D view and without a mouse: a connections panel lists parts and holes, and a learner can place a part, connect two holes, press a button and read a meter from the keyboard. Screen readers get the same readings.

### Parts

Pico, 830-point breadboard, jumper wires in ten colours, resistors (E12 values), LEDs (red, green, yellow, blue, RGB), tactile buttons, a 10 k potentiometer, a light sensor, an NTC thermistor, ceramic and electrolytic capacitors, 1N4148 and 1N4007 diodes, a 2N3904 transistor, a logic-level MOSFET, a DC motor, an SG90 servo, a piezo buzzer, an SSD1306 display (I2C), a temperature sensor (I2C), an accelerometer (SPI), and a seven-segment display.

## The other pages

- **Learn**: the course. Phases, modules and steps, as on C/C++ Arena. Every step has a short lesson and one to three challenges. Most challenges are done on the Bench: the learner writes the code, wires the circuit, or both, and the check watches what the hardware does (pin timing, serial output, bus traffic, voltages, currents, which task ran when). Every step has hints that are revealed one at a time, and a solution. The curriculum is in [CURRICULUM.md](CURRICULUM.md).
- **Bench** (`/bench`): the free workbench, with an editor, serial console, debugger and instruments, and example projects to open.
- **Debugger**: breakpoints, step into, over and out, call stack, variables, registers, memory, disassembly beside source, and the peripheral registers by name with their bits. It appears next to the editor wherever firmware runs.
- **Projects**: guided builds in milestones, such as a reaction timer, a thermostat with hysteresis, a motor speed controller with PID, a data logger with a command line, and a multi-task sensor hub on FreeRTOS.
- **Deathmatch**: quick drills with lives, streaks and spaced review, as on C/C++ Arena. Predict the register value, spot the race, read the scope trace, pick the resistor, find the volatile bug, interview questions.
- **Sprint**: the learner joins a simulated team that builds firmware for a product over three two-week sprints. They refine stories, estimate, plan to a capacity, run a Kanban board with a work-in-progress limit, answer in stand-ups, review a teammate's code, handle a defect that a tester finds, hold a retrospective, and read a burndown chart that follows from their choices. Their decisions have consequences that they can trace. It also covers requirements traceability, the V-model, and how Agile is done in regulated and defense work.
- **Office**: short lessons and graded tasks for Excel, Word and PowerPoint built around engineering work: analyse a test log (formulas, lookups, a pivot table, a chart with labelled axes), write a requirements or test document (styles, numbered headings, a table of contents, captions, tracked changes), make a design-review deck. The learner downloads a real starter file, works in their own Office (or the free web version), and drops the file on the page. The page opens it locally, checks what is in it, and says exactly what is missing. The file never leaves the browser. For quick practice there is also a small spreadsheet in the page with a working formula engine.
- **Career**: the job-ad table above, with the learner's own evidence for each line: which modules, projects, sprints and files they finished. Paste a job ad and see which of its requirements the course covers, which are done, and which it does not teach. Sample resume lines are built only from what the learner has finished. Interview practice.
- **Profile**: progress, settings, export and import of progress as a file.
- **Terms and privacy** (`/terms/`): the rules, the licenses, and what the browser keeps. Every sentence is true of the site's code. A learner accepts the terms once, before the first run of a program. Wiring, measuring, reading, drills and Office tasks do not ask.

## Voice

Plain, exact, friendly, for a beginner. Say what to do and what to look for. Explain a term when it first appears. No hype, no exclamation marks, no invented statistics, testimonials or partners. Do not promise a job or call anything a certification. Raspberry Pi and Microsoft are named only to say what is used, and never as if they endorsed the site.

## Quality

- WCAG 2.2 AA, checked by axe on every kind of page in both themes. Reduced motion is respected. Works at 360 px wide: on a phone, lessons, drills, Sprint, Office and Career are complete, and the Bench can be viewed, tapped and wired through the connections panel.
- The first page loads under 250 KB of compressed JavaScript. The 3D code, the editor and the compiler load only when needed, with progress shown and a size stated first (the compiler is a large download, once, then cached).
- Works offline once visited.
- Every challenge in the course is proven by a check: its solution, built with the shipped compiler and run on the emulated board, passes, and its starting code does not.
