#!/usr/bin/env bash
# Packs the board support that learners' firmware is compiled against into vendor/toolchain/sdk.tar.gz:
# pico-sdk 2.2.0, the FreeRTOS kernel, newlib, libstdc++ and libgcc for Cortex-M0+, and Clang's own headers.
# Needs: gcc-arm-none-eabi, libnewlib-arm-none-eabi, libstdc++-arm-none-eabi-newlib, cmake, ninja.
#   PICO_SDK_PATH=... FREERTOS_KERNEL_PATH=... CLANG_HEADERS=<dir with stddef.h, stdint.h, ...> toolchain/build-sdk.sh
# THIRD_PARTY_NOTICES.md says which versions are in git. After a rebuild, bring it and public/licenses/ up to date.
set -euo pipefail
: "${PICO_SDK_PATH:?}" "${FREERTOS_KERNEL_PATH:?}" "${CLANG_HEADERS:?}"
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cmake -G Ninja -S "$here/sdk" -B "$work/b" -DCMAKE_BUILD_TYPE=Release -DCMAKE_EXPORT_COMPILE_COMMANDS=1 >/dev/null
ninja -C "$work/b" >/dev/null
out=$work/sdk; mkdir -p "$out/include" "$out/lib"
python3 - "$work/b" "$out" <<'PY'
import json, re, shutil, subprocess, sys, pathlib
b, out = map(pathlib.Path, sys.argv[1:])
cmds = json.loads((b / "compile_commands.json").read_text())
c = next(x["command"] for x in cmds if x["file"].endswith("/sdk/main.c"))
clash = []
for d in re.findall(r"(?:-I|-isystem )(\S+)", c):  # one include folder instead of 66; the first folder wins, as it does for the compiler
    d = pathlib.Path(d)
    if d.name == "sdk" or not d.is_dir():
        d = d if d.is_dir() else None
    if not d: continue
    for f in d.rglob("*"):
        if f.suffix not in (".h", ".hpp", ".inc", ".S", ""): continue
        if not f.is_file() or ".git" in f.parts: continue
        t = out / "include" / f.relative_to(d)
        if t.exists():
            if t.read_bytes() != f.read_bytes(): clash.append(str(f))
            continue
        t.parent.mkdir(parents=True, exist_ok=True); shutil.copy(f, t)
def relative(m):  # CMake writes this machine's absolute paths into the generated headers
    t = out / "include" / m[2]
    if not t.exists():
        t.parent.mkdir(parents=True, exist_ok=True); shutil.copy(m[1] + m[2], t)
    return f'#include "{m[2]}"'
for f in list((out / "include").rglob("*.h")):
    text = f.read_text(errors="surrogateescape")
    fixed = re.sub(r'#include "(/[^"]*/include/)([^"]+)"', relative, text)
    if fixed != text: f.write_text(fixed, errors="surrogateescape")
if clash: print("kept the first of:", *clash, sep="\n  ")
link = subprocess.run(["ninja", "-C", str(b), "-t", "commands", "fw.elf"], capture_output=True, text=True, check=True).stdout.splitlines()[-1]
objs = [b / o for o in re.findall(r"\S+\.o\b", link) if not o.endswith("fw.dir/main.c.o")]
boot = [o for o in objs if "bs2_default" in o.name or o.name == "crt0.S.o"]
libs = [o for o in objs if o not in boot]
for i, o in enumerate(libs):
    shutil.copy(o, b / f"o{i:03}_{o.name}")
subprocess.run(["arm-none-eabi-strip", "--strip-debug", *[str(b / f"o{i:03}_{o.name}") for i, o in enumerate(libs)]], check=True)
subprocess.run(["arm-none-eabi-ar", "rcs", str(out / "lib/libpico.a"), *[str(b / f"o{i:03}_{o.name}") for i, o in enumerate(libs)]], check=True)
for o in boot:
    shutil.copy(o, out / "lib" / ("crt0.o" if "crt0" in o.name else "boot2.o"))
    subprocess.run(["arm-none-eabi-strip", "--strip-debug", str(out / "lib" / ("crt0.o" if "crt0" in o.name else "boot2.o"))], check=True)
defs = [d for d in re.findall(r"-D(\S+)", c) if not d.startswith(("PICO_CONFIG_RTOS", "NDEBUG", "PICO_CMAKE_BUILD_TYPE"))] + ["PICO_CONFIG_RTOS_ADAPTER_HEADER=freertos_sdk_config.h"]
wraps = re.findall(r"-Wl,(--wrap=\S+)", link)
(out / "flags.json").write_text(json.dumps({"defines": [d.replace('\\"', '"') for d in defs], "wraps": wraps}, indent=1))
region = (b / "pico_flash_region.ld").read_text()
script = pathlib.Path(re.search(r"--script=(\S+)", link)[1]).read_text()
(out / "lib/memmap.ld").write_text(re.sub(r'INCLUDE "pico_flash_region.ld"', lambda _: region.strip(), script))
PY
gcc() { arm-none-eabi-gcc -mcpu=cortex-m0plus -mthumb "$@"; }
for l in libc_nano.a libm.a libstdc++_nano.a libsupc++_nano.a libnosys.a libgcc.a; do cp "$(gcc -print-file-name=$l)" "$out/lib/"; done
( cd "$out/lib" && arm-none-eabi-strip --strip-debug ./*.a )
newlib=$(echo | arm-none-eabi-g++ -mcpu=cortex-m0plus -mthumb -xc++ -E -v - 2>&1 | sed -n '/^#include </,/^End/p' | grep '^ ' | xargs -n1 realpath)
cxx=$(echo "$newlib" | grep -E '/c\+\+/[0-9.]+$' | head -1); cxxt=$(echo "$newlib" | grep -E '/c\+\+/.*thumb' | head -1)
mkdir -p "$out/include-c" "$out/include-c++" "$out/include-clang"
cp -r "$cxx"/. "$out/include-c++/"; rm -rf "$out/include-c++/arm-none-eabi"; cp -r "$cxxt"/. "$out/include-c++/"
libc=$(echo "$newlib" | grep -E '/(newlib|arm-none-eabi/include)$' | head -1); cp -r "$libc"/. "$out/include-c/"; rm -rf "$out/include-c/c++" "$out/include-c/newlib-nano"
for h in "$CLANG_HEADERS"/*.h; do case $(basename "$h") in *intrin*|*cuda*|*opencl*|*hip*|*spirv*|arm_sve*|arm_sme*|arm_neon*|arm_mve*|arm_cde*|altivec*|riscv*|hvx*|hlsl*|openmp*|vec*|msa*|amx*|avx*) ;; *) cp "$h" "$out/include-clang/";; esac; done
mkdir -p "$out/licenses"; cp "$PICO_SDK_PATH/LICENSE.TXT" "$out/licenses/pico-sdk.txt"; cp "$FREERTOS_KERNEL_PATH/LICENSE.md" "$out/licenses/FreeRTOS.md"
if grep -rIl "$PICO_SDK_PATH\|$FREERTOS_KERNEL_PATH\|$work" "$out"; then echo "these files name paths of this machine" >&2; exit 1; fi
tar --sort=name --mtime=@0 --owner=0 --group=0 -C "$out" -cf - . | gzip -9n > "$here/../vendor/toolchain/sdk.tar.gz"
du -sh "$out"/* ; ls -la "$here/../vendor/toolchain/"
