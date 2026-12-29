// The front panels of the four instruments, with their readings as text. The 3D view shows the same instruments on the bench.
import { useEffect, useRef, useState } from "react";
import { METER_MODES, SUPPLY_MAX, type Board, type Lead, type MeterMode } from "../circuit/board.ts";
import type { Readings } from "../emulator/simulation.ts";
import type { Decoder, LogicFrame, LogicSettings } from "../instruments/logic.ts";
import { DIVISIONS, TIMEBASES, VOLTS_PER_DIVISION, type ScopeFrame, type ScopeSettings } from "../instruments/scope.ts";
import { LeadField, Reading, Select, Slider, withUnit } from "./fields";
import { ROWS, drawLogic, drawScope, type ScopeView } from "./screens.ts";

type Common = { board: Board; onBoard: (board: Board) => void };

const MODE_NAMES: Record<MeterMode, string> = {
  off: "Off", volts: "Volts, steady (V⎓)", "ac volts": "Volts, changing (V~)", amps: "Amps, steady (A⎓)", ohms: "Resistance (Ω)", continuity: "Continuity (beeps)", diode: "Diode test",
};
const HOW: Record<MeterMode, string> = {
  off: "Turn the dial to what you want to measure.",
  volts: "Touch two points. The meter shows how much higher the red one is.",
  "ac volts": "Shows how strongly a voltage goes up and down, as its effective value.",
  amps: "Open the circuit and put the meter in the gap, so that the current flows through it. Never touch both sides of a supply: in this position the meter is a short.",
  ohms: "Switch the circuit off, or take the part out, before you measure. Other parts and voltages change the reading.",
  continuity: "The meter beeps when the two points are joined.",
  diode: "Red on the anode, black on the cathode. The display shows the voltage at which it starts to conduct.",
};

export function Meter({ board, readings, onBoard }: Common & { readings: Readings }) {
  const { meter } = readings;
  const touches = board.leads["meter.red"] !== undefined && board.leads["meter.black"] !== undefined;
  const said = board.meter === "off" ? "The meter is off." : !touches ? "Touch the circuit with both probes." : meter ? `${meter.text === "OL" ? "OL, over the limit" : `${meter.text} ${meter.unit}`}${meter.beeps ? ", beeping" : ""}` : "Measuring.";
  return (
    <div className="instrument">
      <p className="meter-display" data-meter role="status" aria-label="Meter reading">{said}</p>
      <div className="connect-form">
        <Select label="Dial" value={board.meter} options={METER_MODES.map((mode) => [mode, MODE_NAMES[mode]] as const)} onChange={(mode) => onBoard({ ...board, meter: mode })} />
        <LeadField board={board} lead="meter.red" label="Red probe on" onBoard={onBoard} />
        <LeadField board={board} lead="meter.black" label="Black probe on" onBoard={onBoard} />
      </div>
      <p className="small muted">{HOW[board.meter]} Points are holes (a25), Pico pins (GP15) or legs (led1 long leg, r1 2).</p>
    </div>
  );
}

export function SupplyPanel({ board, readings, onBoard }: Common & { readings: Readings }) {
  const { supply } = board;
  const now = readings.supply;
  const set = (change: Partial<Board["supply"]>) => onBoard({ ...board, supply: { ...supply, ...change } });
  return (
    <div className="instrument">
      <p className="meter-display" data-supply role="status" aria-label="Supply output">
        {now ? `${now.volts.toFixed(2)} V, ${now.amps.toFixed(3)} A, ${now.limited ? "at its current limit (CC)" : "steady voltage (CV)"}` : "Output off"}
      </p>
      <div className="connect-form">
        <Slider label="Voltage" value={supply.volts} min={0} max={SUPPLY_MAX.volts} step={0.1} text={`${supply.volts.toFixed(1)} V`} onChange={(volts) => set({ volts })} />
        <Slider label="Current limit" value={supply.amps} min={0} max={SUPPLY_MAX.amps} step={0.01} text={`${supply.amps.toFixed(2)} A`} onChange={(amps) => set({ amps })} />
        <button className="btn btn-sm" aria-pressed={supply.on} onClick={() => set({ on: !supply.on })}>{supply.on ? "Switch output off" : "Switch output on"}</button>
      </div>
      <div className="connect-form">
        <LeadField board={board} lead="supply.plus" label="Red (+) lead on" onBoard={onBoard} />
        <LeadField board={board} lead="supply.minus" label="Black (−) lead on" onBoard={onBoard} />
      </div>
      <p className="small muted">Set the limit a little above what the circuit needs. After a mistake the supply then lowers its voltage before something burns. Join the black lead to the Pico's GND when both feed one circuit.</p>
    </div>
  );
}

export type ScopeState = { settings: ScopeSettings; view: ScopeView };
export const SCOPE_START: ScopeState = {
  settings: { secondsPerDivision: 0.001, source: 1, rising: true, level: 1.5, mode: "auto", running: true },
  view: { volts: [1, 1], shift: [0, -3], level: 1.5, source: 1, cursors: null },
};

export function ScopePanel({ board, onBoard, frame, state, onState, onArm }: Common & {
  frame: ScopeFrame | null; state: ScopeState; onState: (state: ScopeState) => void; onArm: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { settings, view } = state;
  useEffect(() => drawScope(canvas.current!, frame, view), [frame, view]);
  const set = (change: Partial<ScopeSettings>) => {
    const next = { ...settings, ...change };
    onState({ settings: next, view: { ...view, level: next.level, source: next.source } });
  };
  const show = (change: Partial<ScopeView>) => onState({ settings, view: { ...view, ...change } });
  const pair = (values: [number, number], i: number, value: number) => values.map((old, k) => (k === i ? value : old)) as [number, number];
  const { cursors } = view;
  const perVolt = view.volts[settings.source - 1];
  return (
    <div className="instrument scope">
      <canvas ref={canvas} width={800} height={480} className="screen" role="img" aria-label="Oscilloscope screen. The measurements below say what it shows." />
      <dl className="measures" aria-label="Scope measurements">
        <Reading label="Trigger"><span data-trigger>{!frame ? "Waiting" : frame.stopped ? "Single shot taken" : frame.triggered ? "Triggered" : "No trigger"}</span></Reading>
        {([0, 1] as const).map((i) => {
          const measured = frame?.measures[i];
          return (
            <Reading key={i} label={`Channel ${i + 1}`}>
              <span data-channel={i + 1}>{!measured ? "Nothing connected"
                : `${withUnit(measured.high - measured.low, "V")} peak to peak, ${withUnit(measured.low, "V")} to ${withUnit(measured.high, "V")}, mean ${withUnit(measured.mean, "V")}${measured.hertz ? `, ${withUnit(measured.hertz, "Hz")}` : ""}`}</span>
            </Reading>
          );
        })}
        {cursors && (
          <Reading label="Cursors">
            <span data-cursors>{`${withUnit(Math.abs(cursors.times[1] - cursors.times[0]) * settings.secondsPerDivision, "s")} apart${cursors.times[0] === cursors.times[1] ? "" : ` (${withUnit(1 / (Math.abs(cursors.times[1] - cursors.times[0]) * settings.secondsPerDivision), "Hz")})`}, ${withUnit(Math.abs(cursors.levels[1] - cursors.levels[0]) * perVolt, "V")} apart`}</span>
          </Reading>
        )}
      </dl>
      <div className="connect-form">
        <Select label="Time per division" value={settings.secondsPerDivision} options={TIMEBASES.map((s) => [s, withUnit(s, "s")] as const)} onChange={(secondsPerDivision) => set({ secondsPerDivision })} />
        <Select label="Trigger on" value={settings.source} options={[[1, "Channel 1"], [2, "Channel 2"]]} onChange={(source) => set({ source })} />
        <Select label="Edge" value={settings.rising ? "up" : "down"} options={[["up", "Rising"], ["down", "Falling"]]} onChange={(edge) => set({ rising: edge === "up" })} />
        <Slider label="Trigger level" value={settings.level} min={-5} max={15} step={0.1} text={`${settings.level.toFixed(1)} V`} onChange={(level) => set({ level })} />
        <Select label="Mode" value={settings.mode} options={[["auto", "Auto"], ["normal", "Normal"], ["single", "Single"]]} onChange={(mode) => { set({ mode }); if (mode === "single") onArm(); }} />
        {settings.mode === "single" && <button className="btn btn-sm" onClick={onArm}>Arm</button>}
        <button className="btn btn-sm" aria-pressed={!settings.running} onClick={() => set({ running: !settings.running })}>{settings.running ? "Hold" : "Run"}</button>
      </div>
      {([0, 1] as const).map((i) => (
        <fieldset key={i} className="connect-form">
          <legend>Channel {i + 1}</legend>
          <LeadField board={board} lead={`scope.${i + 1}` as Lead} label="Probe on" onBoard={onBoard} />
          <Select label="Volts per division" value={view.volts[i]} options={VOLTS_PER_DIVISION.map((v) => [v, withUnit(v, "V")] as const)} onChange={(volts) => show({ volts: pair(view.volts, i, volts) })} />
          <Slider label="Position" value={view.shift[i]} min={-4} max={4} step={0.25} text={`${view.shift[i]} divisions`} onChange={(shift) => show({ shift: pair(view.shift, i, shift) })} />
        </fieldset>
      ))}
      <div className="connect-form">
        <LeadField board={board} lead="scope.ground" label="Ground clip on" onBoard={onBoard} />
        <button className="btn btn-sm" aria-pressed={cursors !== null} onClick={() => show({ cursors: cursors ? null : { times: [-1, 1], levels: [-1, 1] } })}>Cursors</button>
      </div>
      {cursors && (
        <fieldset className="connect-form">
          <legend>Cursors</legend>
          {([0, 1] as const).map((i) => (
            <Slider key={`t${i}`} label={`Time ${i + 1}`} value={cursors.times[i]} min={-DIVISIONS / 2} max={DIVISIONS / 2} step={0.05} text={withUnit(cursors.times[i] * settings.secondsPerDivision, "s")} onChange={(value) => show({ cursors: { ...cursors, times: pair(cursors.times, i, value) } })} />
          ))}
          {([0, 1] as const).map((i) => (
            <Slider key={`v${i}`} label={`Voltage ${i + 1}`} value={cursors.levels[i]} min={-ROWS / 2} max={ROWS / 2} step={0.05} text={withUnit((cursors.levels[i] - view.shift[settings.source - 1]) * perVolt, "V")} onChange={(value) => show({ cursors: { ...cursors, levels: pair(cursors.levels, i, value) } })} />
          ))}
        </fieldset>
      )}
    </div>
  );
}

export const LOGIC_START: LogicSettings = { seconds: 0.001, trigger: { channel: 0, rising: false }, decoder: { kind: "none" }, running: true };
const SPANS = [1e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2, 5e-2, 0.1, 0.5, 1];
const CHANNELS = Array.from({ length: 8 }, (_, i) => [i, `Channel ${i}`] as const);
const DECODERS: Record<Decoder["kind"], Decoder> = {
  none: { kind: "none" }, uart: { kind: "uart", channel: 0, baud: 115200 }, i2c: { kind: "i2c", data: 0, clock: 1 }, spi: { kind: "spi", clock: 0, out: 1, in: 2, select: 3, mode: 0 },
};
const ROLES: Record<string, string> = { channel: "Data", data: "SDA", clock: "Clock", out: "MOSI", in: "MISO", select: "CS" };

export function LogicPanel({ board, onBoard, frame, settings, onSettings }: Common & { frame: LogicFrame | null; settings: LogicSettings; onSettings: (settings: LogicSettings) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { decoder, trigger } = settings;
  const [names] = useState(() => CHANNELS.map(([i]) => `D${i}`));
  useEffect(() => drawLogic(canvas.current!, frame, names), [frame, names]);
  const set = (change: Partial<LogicSettings>) => onSettings({ ...settings, ...change });
  const roles = Object.entries(decoder).filter(([key]) => key in ROLES) as [string, number][];
  return (
    <div className="instrument">
      <canvas ref={canvas} width={800} height={360} className="screen" role="img" aria-label="Logic analyzer screen. The list below has the decoded bytes." />
      <div className="connect-form">
        <Select label="Window" value={settings.seconds} options={SPANS.map((s) => [s, withUnit(s, "s")] as const)} onChange={(seconds) => set({ seconds })} />
        <Select label="Trigger" value={trigger ? trigger.channel : -1} options={[[-1, "None"], ...CHANNELS]} onChange={(channel) => set({ trigger: channel < 0 ? null : { channel, rising: trigger?.rising ?? false } })} />
        {trigger && <Select label="Edge" value={trigger.rising ? "up" : "down"} options={[["up", "Rising"], ["down", "Falling"]]} onChange={(edge) => set({ trigger: { ...trigger, rising: edge === "up" } })} />}
        <Select label="Decode" value={decoder.kind} options={[["none", "Nothing"], ["uart", "UART"], ["i2c", "I2C"], ["spi", "SPI"]]} onChange={(kind) => set({ decoder: DECODERS[kind] })} />
        {roles.map(([key, channel]) => <Select key={key} label={ROLES[key]} value={channel} options={CHANNELS} onChange={(value) => set({ decoder: { ...decoder, [key]: value } as Decoder })} />)}
        {decoder.kind === "uart" && <Select label="Baud rate" value={decoder.baud} options={[9600, 19200, 38400, 57600, 115200, 230400].map((baud) => [baud, String(baud)] as const)} onChange={(baud) => set({ decoder: { ...decoder, baud } })} />}
        {decoder.kind === "spi" && <Select label="Mode" value={decoder.mode} options={[0, 1, 2, 3].map((mode) => [mode, String(mode)] as const)} onChange={(mode) => set({ decoder: { ...decoder, mode } })} />}
        <button className="btn btn-sm" aria-pressed={!settings.running} onClick={() => set({ running: !settings.running })}>{settings.running ? "Hold" : "Run"}</button>
      </div>
      {decoder.kind !== "none" && (
        <ol className="decoded" aria-label="Decoded" tabIndex={0}>
          {(frame?.decoded ?? []).slice(0, 200).map(({ from, text }, i) => <li key={i}><span className="muted">{withUnit(from, "s")}</span> {text}</li>)}
          {!frame?.decoded.length && <li>Nothing decoded in this window.</li>}
        </ol>
      )}
      <fieldset className="connect-form">
        <legend>Channels</legend>
        {CHANNELS.map(([i]) => <LeadField key={i} board={board} lead={`logic.${i}` as Lead} label={`D${i} on`} onBoard={onBoard} />)}
        <LeadField board={board} lead="logic.ground" label="Ground on" onBoard={onBoard} />
      </fieldset>
    </div>
  );
}
