# Curriculum

Each module has 3 to 6 steps. Each step has a lesson, one to three challenges, hints and a solution. Order matters: a step uses only what came before it.

**Phase 1: First light**
1. *Your first circuit*: voltage, current, resistance, Ohm's law, a safe LED, the breadboard, using a multimeter.
2. *Hello, hardware*: what a microcontroller is, flash and reset, `main` that never returns, blink, the serial console.
3. *C you need now*: variables, `if`, loops and functions, all of it moving pins.
4. *Inputs*: buttons, pull-ups and pull-downs, floating pins, bounce and debouncing.

**Phase 2: C for embedded**
5. *Bits*: binary, hex, masks, shifts, set, clear, toggle and test.
6. *Integers that bite*: fixed-width types, overflow, signedness, integer promotion.
7. *Pointers and arrays*, buffers, `const`, and bounds.
8. *Structs, enums and state machines*: a traffic light done properly.
9. *Memory*: flash, RAM, stack, heap, the map file, `static`, and why heaps are often banned.

**Phase 3: Talking to the metal**
10. *Registers*: memory-mapped I/O, `volatile`, reading a datasheet page, blinking with no SDK.
11. *Timers and PWM*: dimming, servo pulses, tone.
12. *Interrupts*: vectors, latency, short handlers, shared data, race conditions, critical sections.
13. *Analog*: ADC, dividers, sampling, noise, averaging, calibration.
14. *Driving loads*: transistors, MOSFETs, motors, flyback diodes, current limits.

**Phase 4: Buses**
15. *UART*: framing, baud, ring buffers, parsing a command, checksums.
16. *I2C*: addresses, pull-ups, ACK, reading a sensor, an unresponsive bus.
17. *SPI*: modes, chip select, speed, reading an accelerometer.
18. *DMA and PIO*: moving data without the core.

**Phase 5: Finding faults**
19. *The debugger*: breakpoints, stepping, watch, hard faults and what the stacked registers say.
20. *Scope and logic analyzer*: triggers, measuring timing, decoding a bus, finding a glitch.
21. *Broken boards*: a set of faulty circuits and firmware to diagnose.

**Phase 6: Real time**
22. *What real time means*: deadlines, jitter, worst case, super-loop, rate-monotonic scheduling.
23. *FreeRTOS tasks*: priorities, states, delays, stack sizing.
24. *Queues, semaphores and mutexes*: passing data, priority inversion shown on a scope, deadlock.
25. *Interrupts with an RTOS*, software timers, the watchdog, low power.

**Phase 7: C++ for embedded**
26. *From C to C++*: classes, constructors, RAII for pins and locks, references.
27. *Zero-cost tools*: templates, `constexpr`, `std::array`, `enum class`, what to avoid and why.
28. *A driver in C++*: interface, implementation, test double.

**Phase 8: Professional practice**
29. *Structure*: hardware abstraction, modules, error handling, fixed-point maths, a PID controller.
30. *Testing firmware*: unit tests on the host, fakes, hardware-in-the-loop, assertions.
31. *Standards and safety*: MISRA C, static analysis, code review, requirements traceability, DO-178C and IEC 61508 in outline.
32. *Git and builds*: branches, commits, pull requests, cross-compiling, versions, releases.
