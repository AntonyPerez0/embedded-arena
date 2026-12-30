// The bench as it runs: the board's circuit, the Pico's firmware and everything that they move advance together on one simulated clock.
// The same inputs at the same simulated times always give the same results, however fast this machine is.
import { GPIOPinState } from "rp2040js";
import { isPlaced, type Board, type Lead, type Part } from "../circuit/board.ts";
import { Circuit, OPEN_OHMS, ldrOhms, ntcOhms, type Drive } from "../circuit/circuit.ts";
import { THERMAL, warm } from "../circuit/heat.ts";
import { Adxl345 } from "../devices/adxl345.ts";
import { Servo } from "../devices/servo.ts";
import { Ssd1306 } from "../devices/ssd1306.ts";
import { Tmp102 } from "../devices/tmp102.ts";
import { Tone } from "../devices/tone.ts";
import { Logic, type LogicFrame, type LogicSettings } from "../instruments/logic.ts";
import { readMeter, type MeterReading } from "../instruments/meter.ts";
import { Scope, type ScopeFrame, type ScopeSettings } from "../instruments/scope.ts";
import { Trace } from "../instruments/trace.ts";
import { Buses, type I2cChip, type SpiChip } from "./buses.ts";
import { whatHappened } from "./damage.ts";
import { Pico, type Fault } from "./pico.ts";
import { watchTasks, type Kernel, type Slice } from "./tasks.ts";

const MS = 1e6;
/** The firmware runs in steps of this much simulated time. What a learner does takes effect between two of them. */
const STEP = 1 * MS;
/** While voltages change by themselves, the firmware sees them at least this often. */
const SLICE = 0.05 * MS;
/** The eye adds light up over about this long, so fast PWM looks steady. */
const EYE = 25 * MS;
/** How long a fault stays reported after it was last there, so that one on a blinking pin can be read. */
const HOLD = 1500 * MS;
/** The console runs at 115200 baud: this many bytes arrive in one step. */
const BYTES_PER_STEP = 11;
/** The input's Schmitt trigger: above the first it reads high, below the second low, and in between what it read before. */
const HIGH_VOLTS = 2.0;
const LOW_VOLTS = 0.8;
const MILLIAMPS = [2, 4, 8, 12] as const;
/** A meter shows a new number this often, and averages over the time since the last one. */
const METER_PERIOD = 250 * MS;
/** A wire that nothing holds picks up the mains: this many amps at 50 Hz, through the air. */
const HUM = 40e-9;
/** Above this resistance the hum is worth working out. */
const LOOSE = 2e5;
/** What a finger does: its temperature, how much of the light it lets through, and how long a sensor takes to follow, in ms. */
const FINGER = { celsius: 33, shade: 0.02, tap: 1.5 };
const FOLLOWS = { ntc: 4000, thermometer: 6000, ldr: 30, accelerometer: 8 };
/** The temperature sensor measures anew this often. */
const CONVERSION = 250 * MS;

export type Readings = {
  /** By LED id: the current in amps as the eye sees it, averaged over a few hundredths of a second. "pico" is the LED on the Pico. */
  leds: Record<string, number>;
  faults: string[];
  /** A hard fault has stopped the program. `faults` says what it was. */
  hardFault: boolean;
  /** Motors in turns a second, servos in degrees, buzzers in hertz, and sensors in degrees Celsius or lux. */
  values: Record<string, number>;
  meter: MeterReading | null;
  supply: { volts: number; amps: number; limited: boolean } | null;
};
/** Something was destroyed. `pin` is set when it is one of the Pico's pins. */
export type Damage = { id: string; why: string; pin?: number };

/** What a part does beyond its place in the circuit. */
type Sensor = { part: Part; is: number; tmp?: Tmp102; adxl?: Adxl345 };

export class Simulation {
  onSerial: (byte: number) => void = () => {};
  onDamage: (damage: Damage) => void = () => {};
  /** The program did something that the chip refuses. */
  onFault: (fault: Fault) => void = () => {};
  /** The watchdog has reset the chip, and the program starts anew in another `pico`. */
  onReboot: () => void = () => {};
  /** Simulated time since the bench was opened. */
  nanos = 0;
  private board: Board;
  private circuit: Circuit;
  /** The chip while a program is in it. A debugger looks into it and halts it. */
  pico: Pico | null = null;
  private image: Uint8Array | null = null;
  private kernel: Kernel | null = null;
  /** Which FreeRTOS task had the core when, since the program started. Empty unless `load` was told of the kernel. */
  schedule: Slice[] = [];
  /** When the running firmware was started. */
  private started = 0;
  private readonly levels = new Array<boolean>(30).fill(false);
  /** Pins that listen while hardly anything holds them, with the resistance that does. */
  private loose: { pin: number; ohms: number }[] = [];
  private input: number[] = [];
  /** Button contacts that will open or close, in order of time. */
  private contacts: { nanos: number; id: string; closed: boolean }[] = [];
  private readonly pressed = new Set<string>();
  private presses = 0;
  private eye: Float64Array;
  /** Up to when the circuit has been worked out. */
  private flowed = 0;
  private readonly faults = new Map<string, number>();
  /** How much warmer than the room each part and pin is. */
  private rises: Float64Array;
  private readonly servos = new Map<string, Servo>();
  private readonly tones = new Map<string, Tone>();
  private readonly displays = new Map<string, Ssd1306>();
  private readonly sensors = new Map<string, Sensor>();
  private chips: { i2c: I2cChip[]; spi: SpiChip[] } | null = null;
  /** What instruments record, by lead, and what the grader does, as "probe" and the point. */
  private readonly traces = new Map<string, { trace: Trace; node: number | undefined }>();
  private readonly scope = new Scope();
  private readonly logic = new Logic();
  private metered = { from: 0, volts: 0, squares: 0, amps: 0 };
  private meter: MeterReading | null = null;
  private meterIsSteady = true;

  constructor(board: Board) {
    this.board = board;
    this.circuit = new Circuit(board);
    this.eye = new Float64Array(this.circuit.leds.length);
    this.rises = new Float64Array(this.circuit.heaters.length);
    this.equip();
  }

  /** Rewire the bench. What runs keeps running, as it does on a real one. What was destroyed stays so until it is replaced. */
  setBoard(board: Board): void {
    this.flow(this.nanos);
    const ruined = new Map(this.board.parts.map((part) => [part.id, part]));
    this.rebuild({
      ...board,
      parts: board.parts.map((part) => {
        const old = ruined.get(part.id);
        if (old?.kind !== part.kind) return part;
        return { ...part, ...(old.broken !== undefined && { broken: old.broken }), ...(old.dead && { dead: old.dead }) };
      }),
    });
    this.faults.clear();
  }

  /** Put a new part in the place of a broken one. */
  replace(id: string): void {
    const parts = this.board.parts.map((part): Part => (part.id === id ? { ...part, broken: undefined, dead: undefined } : part));
    this.servos.delete(id);
    this.displays.delete(id);
    this.rebuild({ ...this.board, parts });
  }

  private rebuild(board: Board): void {
    const lights = new Map(this.circuit.leds.map((id, i) => [id, this.eye[i]]));
    const heat = new Map(this.circuit.heaters.map(({ id }, i) => [id, this.rises[i]]));
    this.board = board;
    this.circuit = new Circuit(board, this.circuit);
    this.eye = Float64Array.from(this.circuit.leds, (id) => lights.get(id) ?? 0);
    this.rises = Float64Array.from(this.circuit.heaters, ({ id }) => heat.get(id) ?? 0);
    for (const id of this.pressed) {
      if (!board.parts.some((part) => part.id === id)) this.pressed.delete(id);
      else if (!this.contacts.some((contact) => contact.id === id)) this.circuit.contact(id, true);
      this.circuit.hold(id, true);
    }
    this.equip();
    this.readPins();
  }

  /** Give each part its own model, and forget those of parts that are gone. */
  private equip(): void {
    const { parts, leads, room } = this.board;
    const keep = <T>(models: Map<string, T>, kind: Part["kind"], make: () => T) => {
      for (const id of models.keys()) if (!parts.some((part) => part.id === id && part.kind === kind)) models.delete(id);
      for (const part of parts) if (part.kind === kind && !models.has(part.id)) models.set(part.id, make());
    };
    keep(this.servos, "servo", () => new Servo());
    keep(this.tones, "piezo", () => new Tone());
    keep(this.displays, "oled", () => new Ssd1306());
    const old = new Map(this.sensors);
    this.sensors.clear();
    for (const part of parts) {
      const known = old.get(part.id);
      if (part.kind === "ldr") this.sensors.set(part.id, { part, is: known?.is ?? room.lux });
      if (part.kind === "ntc") this.sensors.set(part.id, { part, is: known?.is ?? room.celsius });
      if (part.kind === "thermometer") this.sensors.set(part.id, { part, is: known?.is ?? room.celsius, tmp: known?.tmp ?? new Tmp102() });
      if (part.kind === "accelerometer") this.sensors.set(part.id, { part, is: 0, adxl: known?.adxl ?? new Adxl345() });
    }
    this.sense(0);
    this.chips = null;
    for (const [key, entry] of this.traces) {
      if (key.startsWith("probe ")) entry.node = this.circuit.nodeOf(key.slice(6));
      else if (leads[key as Lead] === undefined) this.traces.delete(key);
    }
    for (const [lead, point] of Object.entries(leads) as [Lead, string][]) {
      if (!/^(scope\.[12]|logic\.\d)$/.test(lead)) continue;
      const node = this.circuit.nodeOf(point);
      const known = this.traces.get(lead);
      if (known) known.node = node;
      else this.traces.set(lead, { trace: new Trace(), node });
    }
    this.record(true);
    this.metered = { from: this.nanos, volts: 0, squares: 0, amps: 0 };
    this.meterIsSteady = false;
  }

  /** Put a firmware image in the Pico and start it, or null to hold the Pico in reset. With `kernel` the tasks are recorded. */
  load(image: Uint8Array | null, kernel: Kernel | null = null): void {
    this.schedule = [];
    this.image = image;
    this.kernel = kernel;
    this.input = [];
    this.start(image && new Pico(image));
  }

  private start(chip: Pico | null): void {
    this.flow(this.nanos);
    this.levels.fill(false);
    this.started = this.nanos;
    this.pico = chip;
    const { pico } = this;
    if (pico) {
      if (this.kernel) watchTasks(pico, this.kernel, (task, resumed) => void this.schedule.push({ task, from: this.started + pico.nanos, resumed }));
      pico.onSerial = (byte) => this.onSerial(byte);
      pico.onFault = (fault) => this.onFault(fault);
      pico.onPin = (pin, _, nanos) => {
        this.flow(this.started + nanos);
        this.circuit.drive(pin, this.driveOf(pin));
        this.switched();
      };
      // The converter takes its sample when the firmware asks for it.
      const { adc } = pico.mcu;
      const convert = adc.onADCRead;
      adc.onADCRead = (channel) => {
        this.flow(this.started + pico.nanos);
        if (channel < 4) adc.channelValues[channel] = Math.max(0, Math.min(4095, Math.round((this.pinVolts(26 + channel) / 3.3) * 4096)));
        else adc.channelValues[4] = Math.round(((0.706 - (this.board.room.celsius + 4 - 27) * 0.001721) / 3.3) * 4096);
        convert(channel);
      };
      new Buses(pico, {
        circuit: () => this.circuit,
        now: () => this.started + pico.nanos,
        i2c: () => this.wired().i2c,
        spi: () => this.wired().spi,
        watched: (node) => [...this.traces.values()].some((entry) => entry.node === node),
        draw: (node, time, volts, jump) => {
          for (const { trace, node: on } of this.traces.values()) if (on === node) trace[jump ? "jump" : "line"](time, volts);
        },
        problem: (text) => this.faults.set(text, this.nanos),
      });
    }
    this.readPins();
  }

  reset(): void {
    this.load(this.image, this.kernel);
  }

  get running(): boolean {
    return this.pico !== null;
  }

  /** Type into the serial console. */
  send(text: string): void {
    if (this.pico) this.input.push(...new TextEncoder().encode(text));
  }

  /**
   * Press a part or let it go. A button's contacts bounce for a few milliseconds, a little differently each time.
   * A finger on a light sensor shades it, one on a temperature sensor warms it, one on a motor's shaft slows it, and a tap shakes an accelerometer.
   */
  press(id: string, down: boolean): void {
    if (this.pressed.has(id) === down) return;
    if (down) this.pressed.add(id);
    else this.pressed.delete(id);
    const sensor = this.sensors.get(id);
    if (sensor?.adxl && down) sensor.is = FINGER.tap;
    this.flow(this.nanos);
    this.circuit.hold(id, down);
    if (!this.board.parts.some((part) => part.id === id && part.kind === "button")) return;
    this.contacts = this.contacts.filter((contact) => contact.id !== id);
    let at = this.nanos;
    let noise = ++this.presses;
    const random = () => (noise = (noise * 48271) % 2147483647) / 2147483647;
    random();
    const bounces = 2 + Math.floor(random() * 4);
    for (let i = 0; i <= 2 * bounces; i++) {
      this.contacts.push({ nanos: at, id, closed: down === (i % 2 === 0) });
      at += (0.05 + 0.45 * random()) * MS;
    }
    this.contacts.sort((a, b) => a.nanos - b.nanos);
  }

  /** Advance the bench by one step of simulated time, or by less when a debugger halts the program. While it is halted everything stands still. */
  step(): void {
    if (this.pico?.halted) return;
    const start = this.nanos;
    const end = start + STEP;
    for (let i = 0; i < BYTES_PER_STEP && this.input.length > 0 && this.pico!.receive(this.input[0]); i++) this.input.shift();
    while (this.contacts.length > 0 && this.contacts[0].nanos <= end && this.runTo(this.contacts[0].nanos)) {
      const { id, closed } = this.contacts.shift()!;
      this.flow(this.nanos);
      this.circuit.contact(id, closed);
      this.switched();
    }
    this.runTo(end);
    this.flow(this.nanos);
    const passed = (this.nanos - start) / MS;
    this.sense(passed);
    for (const [id, servo] of this.servos) {
      const volts = this.supplyOf(id, 1, 0);
      servo.advance(volts, this.nanos / MS, passed);
      this.circuit.servo(id, servo.moving(volts, this.nanos / MS));
    }
    // The pads also change in ways that the emulator does not report, such as a new drive strength.
    this.readPins();
    this.breakHot();
    for (const [fault, seen] of this.faults) if (this.nanos - seen > HOLD) this.faults.delete(fault);
  }

  /** True when nothing on the bench will change until someone touches it. */
  get settled(): boolean {
    const { circuit } = this;
    const { leds, faults, watts } = circuit.solution;
    return !this.pico && this.contacts.length === 0 && !circuit.moving && this.meterIsSteady
      && this.eye.every((amps, i) => amps === leds[i]) && this.faults.size === faults.length
      && [...this.sensors.values()].every((sensor) => sensor.is === this.goalOf(sensor))
      && circuit.heaters.every(({ kind }, i) => watts[i] * THERMAL[kind]!.perWatt < THERMAL[kind]!.limit);
  }

  readings(): Readings {
    const { circuit } = this;
    const values: Record<string, number> = {};
    for (const part of this.board.parts) if (part.kind === "motor") values[part.id] = Math.round((circuit.speed(part.id) / (2 * Math.PI)) * 10) / 10;
    for (const [id, servo] of this.servos) values[id] = Math.round(servo.angle * 10) / 10;
    for (const [id, tone] of this.tones) values[id] = Math.round(tone.hertz(this.nanos / MS));
    for (const [id, { is, adxl }] of this.sensors) if (!adxl) values[id] = Math.round(is * 10) / 10;
    const { supply, leads } = this.board;
    const fault = this.pico?.fault;
    const hardFault = fault != null && !fault.isEnd;
    const [plus, minus] = [leads["supply.plus"], leads["supply.minus"]];
    const amps = circuit.solution.amps.get("supply") ?? 0;
    const across = plus && minus ? (circuit.volts(plus) ?? 0) - (circuit.volts(minus) ?? 0) : supply.volts;
    return {
      leds: Object.fromEntries(circuit.leds.map((id, i) => [id, this.eye[i]])),
      faults: [...this.faults.keys(), ...(hardFault ? [`Hard fault. The program ${fault.why}. The chip refuses that, and the program stopped there.`] : [])],
      hardFault,
      values,
      meter: this.meter,
      supply: supply.on ? { volts: Math.round(across * 100) / 100, amps: Math.round(amps * 1000) / 1000, limited: amps >= Math.max(0.001, supply.amps) } : null,
    };
  }

  /** A display's glass: `version` goes up when its picture changes. */
  screens(): { id: string; version: number; picture: () => Uint8Array | null }[] {
    return [...this.displays].map(([id, display]) => ({ id, version: this.isPowered(id, 1, 0) ? display.version : -1, picture: () => (this.isPowered(id, 1, 0) ? display.picture() : null) }));
  }

  /** Record the voltage of a point from now on. Undefined when nothing is connected to it. */
  probe(point: string): Trace | undefined {
    const node = this.circuit.nodeOf(point);
    if (node === undefined) return undefined;
    const key = `probe ${point}`;
    if (!this.traces.has(key)) this.traces.set(key, { trace: new Trace(), node });
    this.record(true);
    return this.traces.get(key)!.trace;
  }

  lookScope(settings: ScopeSettings): ScopeFrame {
    return this.scope.look([this.traces.get("scope.1")?.trace ?? null, this.traces.get("scope.2")?.trace ?? null], settings, this.nanos);
  }
  armScope(): void {
    this.scope.arm(this.nanos);
  }
  lookLogic(settings: LogicSettings): LogicFrame {
    return this.logic.look(Array.from({ length: 8 }, (_, i) => this.traces.get(`logic.${i}` as Lead)?.trace ?? null), settings, this.nanos);
  }

  /** The current through an LED at this moment, in amps, by the names that `readings` uses. */
  amps(led: string): number {
    return this.circuit.solution.leds[this.circuit.leds.indexOf(led)] ?? 0;
  }

  /** The voltage of any metal at this moment, or undefined when nothing is connected to it. */
  volts(point: string): number | undefined {
    return this.circuit.volts(point);
  }

  /** The voltage at one of the Pico's GPIO pins, with the noise that a loose one picks up. */
  pinVolts(pin: number): number {
    const volts = this.circuit.pinVolts(pin);
    const loose = this.loose.find((entry) => entry.pin === pin);
    return loose ? Math.max(-0.3, Math.min(3.6, volts + loose.ohms * HUM * hum(this.flowed, pin))) : volts;
  }

  /** False when a debugger halted the program on the way. */
  private runTo(nanos: number): boolean {
    if (!this.pico) {
      this.nanos = Math.max(this.nanos, nanos);
      return true;
    }
    while (this.nanos < nanos && !this.pico.halted) {
      const { pico } = this;
      pico.runUntil((this.circuit.moving ? Math.min(nanos, this.nanos + SLICE) : nanos) - this.started);
      this.nanos = this.started + pico.nanos;
      if (this.circuit.moving) {
        this.flow(this.nanos);
        this.applyVolts();
      }
      if (pico.hasExpired) {
        this.start(new Pico(this.image!, pico));
        this.onReboot();
      }
    }
    return !this.pico.halted;
  }

  /** Let the circuit work up to a moment: charges flow, motors turn, parts warm up, and the eye and the instruments take in what they see. */
  private flow(nanos: number): void {
    const passed = nanos - this.flowed;
    if (passed <= 0) return;
    this.circuit.advance(passed / 1e9, (seconds) => {
      this.flowed += seconds * 1e9;
      this.look(seconds * 1e9);
    });
    this.flowed = nanos;
  }

  /** Take in `passed` nanoseconds, during which currents were as they are now. */
  private look(passed: number): void {
    const { solution, heaters, moving } = this.circuit;
    const { leds, faults, watts } = solution;
    const fades = Math.exp(-passed / EYE);
    for (let i = 0; i < leds.length; i++) {
      const apart = (this.eye[i] - leds[i]) * fades;
      this.eye[i] = Math.abs(apart) < 1e-8 ? leds[i] : leds[i] + apart;
    }
    for (let i = 0; i < heaters.length; i++) this.rises[i] = warm(this.rises[i], watts[i], THERMAL[heaters[i].kind]!, passed / 1e9);
    for (const fault of faults) this.faults.set(fault, this.flowed);
    if (moving) {
      this.record(false);
      this.listen();
    }
    this.measure(passed);
  }

  /** Something in the circuit was switched: show everyone the new voltages. */
  private switched(): void {
    this.record(true);
    this.listen();
    this.applyVolts();
  }

  private record(jump: boolean): void {
    for (const { trace, node } of this.traces.values()) {
      const volts = node === undefined ? 0 : this.circuit.solution.volts[node];
      if (jump && !this.circuit.moving) trace.jump(this.flowed, volts);
      else trace.line(this.flowed, volts);
    }
  }

  /** Servos and buzzers follow the voltage on their legs. */
  private listen(): void {
    const now = this.flowed / MS;
    for (const [id, servo] of this.servos) servo.signal(this.supplyOf(id, 2, 0), now);
    for (const [id, tone] of this.tones) tone.signal(Math.abs(this.supplyOf(id, 0, 1)), now);
    for (const { device, selected } of this.wired().spi) if (!selected) device.select();
  }

  private measure(passed: number): void {
    const { meter, leads } = this.board;
    if (meter === "off" || !leads["meter.red"] || !leads["meter.black"]) {
      this.meter = null;
      this.meterIsSteady = true;
      return;
    }
    const volts = (this.circuit.volts(leads["meter.red"]) ?? 0) - (this.circuit.volts(leads["meter.black"]) ?? 0);
    this.metered.volts += volts * passed;
    this.metered.squares += volts * volts * passed;
    this.metered.amps += (this.circuit.solution.amps.get("meter") ?? 0) * passed;
    const span = this.flowed - this.metered.from;
    if (span < METER_PERIOD) return;
    const mean = this.metered.volts / span;
    const reading = readMeter(meter, mean, this.metered.amps / span, Math.sqrt(Math.max(0, this.metered.squares / span - mean * mean)));
    this.meterIsSteady = this.meter?.text === reading.text && this.meter.unit === reading.unit;
    this.meter = reading;
    this.metered = { from: this.flowed, volts: 0, squares: 0, amps: 0 };
  }

  /** Where a sensor's light or temperature is going. */
  private goalOf({ part }: Sensor): number {
    const { lux, celsius } = this.board.room;
    const isTouched = this.pressed.has(part.id);
    if (part.kind === "ldr") return isTouched ? lux * FINGER.shade : lux;
    if (part.kind === "accelerometer") return 0;
    return isTouched ? Math.max(celsius, FINGER.celsius) : celsius;
  }

  /** Let the sensors follow the world for some milliseconds. */
  private sense(passed: number): void {
    for (const sensor of this.sensors.values()) {
      const { part, tmp, adxl } = sensor;
      const goal = this.goalOf(sensor);
      const apart = (sensor.is - goal) * Math.exp(-passed / FOLLOWS[part.kind as keyof typeof FOLLOWS]);
      sensor.is = Math.abs(apart) < 0.005 * Math.max(1, Math.abs(goal) / 100) ? goal : goal + apart;
      if (part.kind === "ldr") this.circuit.vary(part.id, step(ldrOhms(sensor.is)));
      if (part.kind === "ntc") this.circuit.vary(part.id, step(ntcOhms(sensor.is)));
      if (tmp) {
        tmp.celsius = sensor.is;
        if (passed === 0 || this.nanos % CONVERSION < passed * MS) tmp.convert();
      }
      if (adxl && part.kind === "accelerometer") {
        const [x, z] = part.tilt.map((degrees) => Math.sin((degrees * Math.PI) / 180));
        // A tap comes from above and dies away within some milliseconds.
        adxl.g = [x, z, Math.sqrt(1 - x * x - z * z) + sensor.is];
      }
    }
  }

  /** Which chips are on which nodes. */
  private wired(): { i2c: I2cChip[]; spi: SpiChip[] } {
    if (this.chips) return this.chips;
    const node = (id: string, leg: number) => this.circuit.nodeOf(`${id}.${leg}`);
    const parts = this.board.parts.filter(isPlaced).filter((part) => part.broken === undefined);
    const { circuit } = this;
    const powered = (id: string, plus: number, minus: number) => () => this.isPowered(id, plus, minus);
    const made = {
      i2c: parts.flatMap((part): I2cChip[] => {
        const device = this.displays.get(part.id) ?? this.sensors.get(part.id)?.tmp;
        if (!device) return [];
        const isOn = part.kind === "oled" ? powered(part.id, 1, 0) : powered(part.id, 0, 1);
        return [{ device, clock: node(part.id, 2), data: node(part.id, 3), get powered() { return isOn(); } }];
      }),
      spi: parts.flatMap((part): SpiChip[] => {
        const device = this.sensors.get(part.id)?.adxl;
        if (!device) return [];
        const isOn = powered(part.id, 1, 0);
        // A line that nothing drives is held high by the board.
        const isLow = () => (circuit.volts(`${part.id}.2`) ?? 3.3) < LOW_VOLTS;
        return [{ device, out: node(part.id, 5), in: node(part.id, 6), clock: node(part.id, 7), get selected() { return isOn() && isLow(); } }];
      }),
    };
    this.chips = made;
    return made;
  }

  /** The voltage between two legs of a part. */
  private supplyOf(id: string, plus: number, minus: number): number {
    return (this.circuit.volts(`${id}.${plus}`) ?? 0) - (this.circuit.volts(`${id}.${minus}`) ?? 0);
  }
  private isPowered(id: string, plus: number, minus: number): boolean {
    return this.supplyOf(id, plus, minus) > 2.2;
  }

  /** What got too hot is destroyed now. */
  private breakHot(): void {
    const i = this.circuit.heaters.findIndex(({ kind }, k) => this.rises[k] > THERMAL[kind]!.limit);
    if (i < 0) return;
    const { id, kind } = this.circuit.heaters[i];
    const pin = kind === "pin" ? Number(id.slice(2)) : undefined;
    const part = this.board.parts.find((p) => (pin === undefined ? p.id === id : p.kind === "pico"))!;
    const why = whatHappened(part, this.circuit.solution, pin);
    this.rebuild({ ...this.board, parts: this.board.parts.map((p): Part => (p !== part ? p : pin === undefined ? { ...p, broken: why } : { ...p, dead: [...(p.dead ?? []), pin] })) });
    this.onDamage({ id: part.id, why, ...(pin !== undefined && { pin }) });
  }

  private driveOf(pin: number): Drive {
    // A chip in reset pulls its pins down weakly.
    if (!this.pico) return "down";
    const gpio = this.pico.mcu.gpio[pin];
    const rest = Buses.rest(this.pico, pin);
    if (rest) return `${rest} ${MILLIAMPS[gpio.driveStrength]}`;
    switch (gpio.value) {
      case GPIOPinState.High: return `high ${MILLIAMPS[gpio.driveStrength]}`;
      case GPIOPinState.Low: return `low ${MILLIAMPS[gpio.driveStrength]}`;
      case GPIOPinState.InputPullUp: return "up";
      case GPIOPinState.InputPullDown: return "down";
      default: return "none";
    }
  }

  private readPins(): void {
    for (let pin = 0; pin < 30; pin++) this.circuit.drive(pin, this.driveOf(pin));
    this.loose = !this.pico ? [] : Array.from({ length: 30 }, (_, pin) => pin)
      .filter((pin) => this.driveOf(pin) === "none")
      .map((pin) => ({ pin, ohms: this.circuit.holding(pin) }))
      .filter(({ ohms }) => ohms > LOOSE);
    this.switched();
  }

  /** Show the firmware the levels at its pins. */
  private applyVolts(): void {
    if (!this.pico) return;
    const { gpio } = this.pico.mcu;
    for (let pin = 0; pin < 30; pin++) {
      const volts = this.loose.length > 0 ? this.pinVolts(pin) : this.circuit.pinVolts(pin);
      const level = volts > HIGH_VOLTS || (volts >= LOW_VOLTS && this.levels[pin]);
      if (level === this.levels[pin]) continue;
      this.levels[pin] = level;
      gpio[pin].setInputValue(level);
    }
  }
}

/** The same resistance for small changes, so that a circuit does not have to be solved for each of them: steps of a quarter of a percent. */
const step = (ohms: number) => Math.exp(Math.round(Math.log(Math.min(ohms, OPEN_OHMS)) * 400) / 400);

/** The mains' hum with some hiss on it, between about -1 and 1. The same moment always gives the same value. */
function hum(nanos: number, pin: number): number {
  const noise = Math.sin(Math.floor(nanos / 20_000) * 12.9898 + pin * 78.233) * 43758.5453;
  return 0.8 * Math.sin((2 * Math.PI * nanos) / 2e7 + pin) + 0.5 * (noise - Math.floor(noise) - 0.5);
}
