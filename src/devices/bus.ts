/** A chip on an I2C bus. True stands for an acknowledged byte. */
export type I2cDevice = {
  readonly address: number;
  start: (read: boolean) => boolean;
  write: (byte: number) => boolean;
  read: () => number;
  stop: () => void;
};
/** A chip on an SPI bus. Its data clock rests high and it reads on the rising edge (mode 3) unless it says otherwise. */
export type SpiDevice = { readonly mode: number; select: () => void; transfer: (byte: number) => number };
