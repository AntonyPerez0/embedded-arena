// What the debugger's window can show of the chip. The page needs only this, not the emulator.

/** So many bytes of memory at a time. */
export const MEMORY_SHOWN = 128;

/** Each peripheral with its header in the SDK and its address. The first ones are those that a beginner meets first. */
export const PERIPHERALS: Record<string, { header: string; base: number }> = {
  SIO: { header: "sio", base: 0xd0000000 },
  IO_BANK0: { header: "io_bank0", base: 0x40014000 },
  PADS_BANK0: { header: "pads_bank0", base: 0x4001c000 },
  RESETS: { header: "resets", base: 0x4000c000 },
  TIMER: { header: "timer", base: 0x40054000 },
  PWM: { header: "pwm", base: 0x40050000 },
  ADC: { header: "adc", base: 0x4004c000 },
  UART0: { header: "uart", base: 0x40034000 },
  UART1: { header: "uart", base: 0x40038000 },
  I2C0: { header: "i2c", base: 0x40044000 },
  I2C1: { header: "i2c", base: 0x40048000 },
  SPI0: { header: "spi", base: 0x4003c000 },
  SPI1: { header: "spi", base: 0x40040000 },
  DMA: { header: "dma", base: 0x50000000 },
  PIO0: { header: "pio", base: 0x50200000 },
  PIO1: { header: "pio", base: 0x50300000 },
  M0PLUS: { header: "m0plus", base: 0xe0000000 },
  WATCHDOG: { header: "watchdog", base: 0x40058000 },
  CLOCKS: { header: "clocks", base: 0x40008000 },
};
