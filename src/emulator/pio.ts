import type { RP2040, StateMachine } from "rp2040js";

const CTRL = 0;
/** The kind of wait in rp2040js that only looking again can end. All others end when somebody writes to or reads from a queue, or sets a flag. */
const FOR_PIN = 1;

/**
 * Runs the PIO state machines on the simulated clock. rp2040js 1.4.4 runs them from the browser's timers, as fast as it can and without
 * their clock divider, so their signals would have nothing to do with the time in the simulation.
 */
export function clockPio(mcu: RP2040): void {
  for (const pio of mcu.pio) {
    pio.run = () => {};
    const start = pio.machines.map((machine) => drive(mcu, machine, () => pio.checkChangedPins()));
    const write = pio.writeUint32.bind(pio);
    pio.writeUint32 = (offset, value) => {
      write(offset, value);
      // The program can also move pins itself, by handing a machine a single instruction.
      pio.checkChangedPins();
      if (offset === CTRL) for (const update of start) update();
    };
  }
}

/** Gives a function to call when the machine may have been switched on or off. */
function drive(mcu: RP2040, machine: StateMachine, changed: () => void): () => void {
  let isRunning = false;
  /** It waits for something that will call checkWait, so it does not have to be looked at. */
  let isParked = false;
  const next = (cycles: number) => {
    const divider = (machine.clockDivInt || 65536) + machine.clockDivFrac / 256;
    alarm.schedule((Math.max(1, cycles) * divider * 1e9) / mcu.clkSys);
  };
  const alarm = mcu.clock.createAlarm(() => {
    const before = machine.cycles;
    machine.step();
    changed();
    isParked = machine.waiting && (machine.waitType as number) !== FOR_PIN;
    if (!isParked) next(machine.cycles - before);
  });
  const look = machine.checkWait.bind(machine);
  machine.checkWait = () => {
    const before = machine.cycles;
    look();
    if (!isParked || machine.waiting) return;
    isParked = false;
    if (isRunning) next(1 + machine.cycles - before);
  };
  return () => {
    if (machine.enabled === isRunning) return;
    isRunning = machine.enabled;
    if (!isRunning) alarm.cancel();
    else if (!isParked) next(1);
  };
}
