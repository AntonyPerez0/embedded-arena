# Third-party components

| Component | Where | Licence |
|---|---|---|
| LLVM, Clang and LLD 22, from the YoWASP fork | `vendor/toolchain/llvm.wasm.gz` | Apache-2.0 with LLVM exceptions |
| wasi-libc, linked into the above | `vendor/toolchain/llvm.wasm.gz` | Apache-2.0, MIT, BSD |
| Raspberry Pi pico-sdk 2.2.0 | `vendor/toolchain/sdk.tar.gz` | BSD-3-Clause |
| FreeRTOS kernel | `vendor/toolchain/sdk.tar.gz` | MIT |
| newlib | `vendor/toolchain/sdk.tar.gz` | BSD and similar permissive licences |
| libgcc and libstdc++ 13.2 | `vendor/toolchain/sdk.tar.gz` | GPL-3.0 with the GCC Runtime Library Exception |
| RP2040 boot ROM, revision B1 | `src/emulator/bootrom.ts` | BSD-3-Clause, Raspberry Pi Ltd |
| Photo studio light "Brown Photostudio 02" and texture "Dark Wood", Poly Haven | `public/bench/` | CC0 |
| Design system, app shell and router helpers from C/C++ Arena | `src/styles.css`, `src/App.tsx`, `src/lib/`, `src/components/Arenas.tsx` | MIT, Copyright (c) 2026 Antony Perez |

npm packages keep the licences in their own folders.
