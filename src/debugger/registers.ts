// The chip's peripheral registers by name, with their bits. The names and descriptions come from the SDK's own headers, which the program
// that is being debugged was built with too.
import { ConsoleLogger, LogLevel, type RP2040 } from "rp2040js";
import { readSdk, type Toolchain } from "../toolchain/build.ts";
import { PERIPHERALS } from "./chip.ts";

type Field = { name: string; from: number; to: number; access: string; about: string; values: Map<number, string> };
type Register = { name: string; offset: number; about: string; fields: Field[] };
export type Bits = { name: string; from: number; to: number; value: number; /** The SDK's name for this value. */ meaning: string; about: string };
/** `value` is null when it cannot be shown, and `why` says the reason. */
export type RegisterValue = { name: string; address: number; value: number | null; why: string; about: string; bits: Bits[] };

/** The registers that a header of the SDK describes, such as hardware/regs/uart.h. */
export function readHeader(text: string): Register[] {
  const found: Register[] = [];
  const prefix = /^\/\/ Register block : (\w+)/m.exec(text)?.[1] ?? "";
  const short = (name: string, start: string) => (name.startsWith(`${start}_`) ? name.slice(start.length + 1) : name);
  let full = "";
  let field: (Field & { full: string }) | null = null;
  let isAbout = false;
  for (const line of text.split("\n")) {
    const register = found[found.length - 1];
    const [, kind, words] = /^\/\/ (Register|Field) +: (\w+)/.exec(line) ?? [];
    if (kind === "Register") {
      full = words;
      field = null;
      found.push({ name: short(words, prefix), offset: 0, about: "", fields: [] });
    } else if (kind === "Field") {
      field = { full: words, name: short(words, full), from: 0, to: 31, access: "", about: "", values: new Map() };
      register.fields.push(field);
    }
    const [, first] = /^\/\/ Description : (.*)$/.exec(line) ?? [];
    const more: string | undefined = isAbout ? /^\/\/ {2,}(\S.*)$/.exec(line)?.[1] : undefined;
    isAbout = first !== undefined || more !== undefined;
    const said = first ?? more;
    if (said !== undefined && said !== "None" && register) {
      const target = field ?? register;
      target.about = `${target.about} ${said}`.trim();
    }
    const [, name, value] = /^#define (\w+)\s+(?:_u\()?("?[\w-]+"?)\)?/.exec(line) ?? [];
    if (!name || !register) continue;
    if (name === `${full}_OFFSET`) register.offset = Number(value);
    if (field && name === `${field.full}_MSB`) field.to = Number(value);
    if (field && name === `${field.full}_LSB`) field.from = Number(value);
    if (field && name === `${field.full}_ACCESS`) field.access = value.replaceAll('"', "");
    if (field && name.startsWith(`${field.full}_VALUE_`)) field.values.set(Number(value), name.slice(field.full.length + 7).toLowerCase());
  }
  return found;
}

/** Reading one of these changes something: it takes a byte out of a queue, claims a lock or clears a flag. */
const TOUCHY = /^(SPINLOCK\d+|INTERP\d_(POP|PEEK)_\w+|FIFO_RD|DIV_\w+|IC_CLR_\w+|SYST_CSR|RXF\d|IC_DATA_CMD|UARTDR|SSPDR|FIFO)$/;
/** rp2040js leaves these out, and writes to the browser's console when they are read. */
const MISSING = /^(FIFO_(ST|WR)|INTERP\d_BASE_1AND0)$/;

const headers = new WeakMap<Toolchain, Map<string, Register[]>>();

/** What the registers of a peripheral hold, read without changing anything. */
export function readPeripheral(tc: Toolchain, mcu: RP2040, name: string): RegisterValue[] {
  const { header, base } = PERIPHERALS[name];
  const known = headers.get(tc) ?? new Map<string, Register[]>();
  headers.set(tc, known);
  if (!known.has(header)) known.set(header, readHeader(readSdk(tc, `include/hardware/regs/${header}.h`)));
  const { logger } = mcu;
  let isMissing = false;
  mcu.logger = Object.assign(new ConsoleLogger(LogLevel.Error), { warn: () => void (isMissing = true), error: () => void (isMissing = true) });
  try {
    return known.get(header)!.map(({ name, offset, about, fields }) => {
      const address = base + offset;
      const empty = { name, address, value: null, about, bits: [] };
      if (TOUCHY.test(name) || fields.some(({ access }) => access === "RF" || access === "RWF")) return { ...empty, why: "Not shown, because reading it changes it." };
      isMissing = MISSING.test(name);
      const value = isMissing ? 0 : mcu.readUint32(address) >>> 0;
      if (isMissing) return { ...empty, why: "The simulated chip does not have this register." };
      const bits = fields.map(({ name, from, to, about, values }) => {
        const part = Math.floor(value / 2 ** from) % 2 ** (to - from + 1);
        return { name, from, to, value: part, meaning: values.get(part) ?? "", about };
      });
      return { ...empty, value, why: "", bits };
    });
  } finally {
    mcu.logger = logger;
  }
}
