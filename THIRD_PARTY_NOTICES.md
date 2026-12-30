# Third-party notices

Embedded Arena hands out compiled copies of the software below. Other people wrote it, and it keeps its own licenses. The license texts are in `public/licenses/` and are published with the site at `/licenses/<file name>`. These notices are published at `/licenses/third-party-notices.txt`.

Each text is a copy from the project's own source, at the version named here. If you change what is in `vendor/toolchain/`, bring this file and `public/licenses/` up to date in the same change.

Embedded Arena is an independent project. It is not affiliated with or endorsed by any of the projects, companies or organizations named here.

## The compiler: `vendor/toolchain/llvm.wasm.gz`

One WebAssembly program, which the browser downloads as `toolchain/llvm.wasm.bin`. `toolchain/build-llvm.sh` says how it was built.

| Part | Version and source | License | Text |
|---|---|---|---|
| LLVM, Clang and LLD, **modified** (see below) | 22.1.0, from the [YoWASP fork](https://github.com/YoWASP/llvm-project) at commit [`97196c8`](https://github.com/YoWASP/llvm-project/commit/97196c8eeb1d495fa43bb8af2fb26af5ef5b89fb) | Apache-2.0 WITH LLVM-exception, older parts also University of Illinois/NCSA | `LLVM-LICENSE.txt`, `Clang-LICENSE.txt`, `LLD-LICENSE.txt` |
| Software by others inside LLVM and libc++: BLAKE3, Henry Spencer's regular expressions, strlcpy, xxHash, MD5, Unicode's conversion code and character names, Ryu | the same commit | CC0-1.0 or Apache-2.0, BSD, ISC, public domain, Unicode, Boost | `LLVM-other-notices.txt` |
| libc++, libc++abi and compiler-rt's builtins, linked into the program | compiled in the npm package [`@yowasp/clang` 22.0.0-git20695-13](https://www.npmjs.com/package/@yowasp/clang/v/22.0.0-git20695-13). [Its build](https://github.com/YoWASP/clang/tree/944dd7c) names the LLVM commit above | Apache-2.0 WITH LLVM-exception, older parts also University of Illinois/NCSA and MIT | `libcxx-LICENSE.txt`, `libcxxabi-LICENSE.txt`, `compiler-rt-LICENSE.txt` |
| [wasi-libc](https://github.com/WebAssembly/wasi-libc), linked into the program, with parts of musl (MIT), musl-fts (BSD-3-Clause), cloudlibc (BSD-2-Clause) and dlmalloc (CC0) | from the same npm package. Its build names commit [`ac020b8`](https://github.com/WebAssembly/wasi-libc/tree/ac020b86fd44bafe60aa4fa12f407d16e3731329) | Apache-2.0 WITH LLVM-exception, Apache-2.0 or MIT | `wasi-libc-LICENSE.txt` and the files that it names: `wasi-libc-LICENSE-APACHE-LLVM.txt`, `wasi-libc-LICENSE-APACHE.txt`, `wasi-libc-LICENSE-MIT.txt`, `musl-COPYRIGHT.txt`, `musl-fts-COPYING.txt`, `cloudlibc-LICENSE.txt` |

The package does not record in itself which commits it was built from. They are the ones that its build has named since 1 March 2026. The package was published on 18 November 2026.

**Changes to LLVM.** YoWASP's commit `97196c8`, on top of LLVM's release 22.1.0, leaves out the use of POSIX features that WebAssembly systems do not have. `toolchain/llvm-wasi-close.patch` in this repository then changes `llvm/lib/Support/Unix/Process.inc`, so that closing a file does not report a stale error. The build has only the ARM backend and only the tools that the site uses, and Binaryen's `wasm-opt` made the result smaller.

## The board support: `vendor/toolchain/sdk.tar.gz`

Headers and compiled libraries for the learner's firmware, which the browser downloads as `toolchain/sdk.tar.bin`. `toolchain/build-sdk.sh` says how the archive was made. The learner's own UF2 file contains parts of it too.

| Part | Version and source | License | Text |
|---|---|---|---|
| [Raspberry Pi pico-sdk](https://github.com/raspberrypi/pico-sdk): `libpico.a`, `crt0.o`, `boot2.o`, `memmap.ld` and headers | [2.2.0](https://github.com/raspberrypi/pico-sdk/tree/2.2.0) | BSD-3-Clause | `pico-sdk-LICENSE.txt` |
| printf by Marco Paland, part of the pico-sdk | the same | MIT | `pico-printf-LICENSE.txt` |
| [FreeRTOS kernel](https://github.com/FreeRTOS/FreeRTOS-Kernel), Copyright (C) Amazon.com, Inc. or its affiliates, and Arm Limited: in `libpico.a`, and headers | the development branch after V11.1.0. The shipped headers are those of commit [`c47de1b`](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/c47de1b5fa835d94dca33d393ff0cd9a24fa4945) of 30 November 2026 | MIT | `FreeRTOS-LICENSE.txt` |
| The kernel's port to the RP2040, by Raspberry Pi | the same | BSD-3-Clause, and MIT | `FreeRTOS-RP2040-port-LICENSE.txt` |
| [newlib](https://sourceware.org/newlib/) and its libgloss: `libc_nano.a`, `libm.a`, `libnosys.a` and headers | 4.4.0.20231231, from Ubuntu 24.04's package `libnewlib-arm-none-eabi` 4.4.0.20231231-2 ([its source](https://launchpad.net/ubuntu/+source/newlib/4.4.0.20231231-2)) | BSD and similar permissive licenses | `newlib-COPYING.txt`, `libgloss-COPYING.txt` |
| **libgcc**: `libgcc.a` | GCC 13.2.1 20231009, Arm's release 13.2.rel1, from Ubuntu 24.04's package `gcc-arm-none-eabi` 15:13.2.rel1-2 | GPL-3.0 with the GCC Runtime Library Exception 3.1 | `GPL-3.0.txt`, `GCC-RUNTIME-LIBRARY-EXCEPTION.txt` |
| **libstdc++**: `libstdc++_nano.a`, `libsupc++_nano.a` and headers | GCC 13.2.1 20231009, Arm's release 13.2.rel1, from Ubuntu 24.04's packages `libstdc++-arm-none-eabi-newlib` and `libstdc++-arm-none-eabi-dev`, both 15:13.2.rel1-2+26 | GPL-3.0 with the GCC Runtime Library Exception 3.1. Some headers also carry the notices of Hewlett-Packard, Silicon Graphics and others, which are still in them | `GPL-3.0.txt`, `GCC-RUNTIME-LIBRARY-EXCEPTION.txt` |
| Clang's own headers | from the LLVM commit above, unchanged | Apache-2.0 WITH LLVM-exception | `Clang-LICENSE.txt` |

**The source of libgcc and libstdc++.** The complete source that these packages were built from can be downloaded without charge:

- GCC 13.2.rel1, with Debian's patches and build files: https://launchpad.net/ubuntu/+source/gcc-arm-none-eabi/15:13.2.rel1-2 (`gcc-arm-none-eabi_13.2.rel1.orig.tar.bz2` and `gcc-arm-none-eabi_13.2.rel1-2.debian.tar.xz`). Debian keeps the same files at https://snapshot.debian.org/package/gcc-arm-none-eabi/15%3A13.2.rel1-2/.
- The build files that make the libstdc++ packages from that source: https://launchpad.net/ubuntu/+source/libstdc++-arm-none-eabi/26 (`libstdc++-arm-none-eabi_26.tar.xz`).

How the versions were established: the libraries and headers from GCC and newlib in the archive are byte for byte those of the packages named here, after `arm-none-eabi-strip --strip-debug` on the libraries. Clang's headers and the headers of FreeRTOS are byte for byte those of the commits named here.

**What was changed.** No source code of pico-sdk, FreeRTOS, newlib or GCC was changed. Debug information was removed from the libraries. The headers of pico-sdk and FreeRTOS were put into one folder, and the absolute paths in the headers that the SDK's build generates were made relative. The object files of both became one library, `libpico.a`, and the flash region was written into `memmap.ld`. Of Clang's headers, those for other processors were mostly left out. `FreeRTOSConfig.h` and `hooks.c`, in `toolchain/sdk/`, are Embedded Arena's own.

## The boot ROM: `src/emulator/bootrom.ts`

The emulated Pico contains the RP2040's boot ROM, revision B1, built from [the published source](https://github.com/raspberrypi/pico-bootrom-rp2040/tree/b1) (commit `00a4a19`, which differs from the tag `b1` only in its README). It is part of the site's scripts.

| Part | License | Text |
|---|---|---|
| The boot ROM, Raspberry Pi (Trading) Ltd. | BSD-3-Clause | `RP2040-bootrom-LICENSE.txt` |
| Its floating-point routines, by Mark Owen: `bootrom/mufplib.S` and `bootrom/mufplib-double.S` | Raspberry Pi licenses them for use on an RP2040 only. Their author also offers them under the GPL, version 2, which is the license used here | `mufplib-LICENSE.txt`, `GPL-2.0.txt` |

The complete source of the ROM, these routines included, can be downloaded at https://github.com/raspberrypi/pico-bootrom-rp2040/tree/b1. Nothing in it was changed.

## The site's pages

- The npm packages and fonts that the site is built from, among them React, React Router, CodeMirror, marked, three.js, rp2040js and browser_wasi_shim (MIT), Lucide icons (ISC), and the Inter and JetBrains Mono fonts (SIL Open Font License 1.1). The build writes the name, version and license text of each one to `licenses/npm-packages.txt`.
- The photo studio light "Brown Photostudio 02" and the texture "Dark Wood" in `public/bench/`, from [Poly Haven](https://polyhaven.com), are [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
- The design system, the app shell, the terms and the agreement started from [C/C++ Arena](https://github.com/AntonyPerez0/cpp-arena) (MIT, Copyright (c) 2026 Antony Perez).

## Only in the repository

These files are for tests. They were saved by Microsoft Office and are not part of the site.

| Files in `test/office/real/` | From | License |
|---|---|---|
| `DataTableCities.xlsx`, `ExcelPivotTableSample.xlsx`, `InlineString.xlsx`, `SimpleScatterChart.xlsx`, `VLookupFullColumn.xlsx`, `58067.docx`, `bar-chart.pptx`, `layouts.pptx` | Apache POI | Apache-2.0 |
| `toc.docx` | docx4j | Apache-2.0 |
| `captions.docx`, `numbered-headings.docx` | Open XML SDK (`table.docx`, `bookmark.docx`) | MIT, Copyright (c) .NET Foundation and Contributors |
