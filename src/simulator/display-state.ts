/** State the simulator worker sends to the UI for a simulated display. */

export type DisplayKind = "lcd1602" | "ssd1306";

/** I2C display wired in the diagram, sent from the UI to the worker. */
export interface DisplayConfig {
  partId: string;
  kind: DisplayKind;
  /** 7-bit I2C address. */
  address: number;
}

export interface Lcd1602State {
  kind: "lcd1602";
  partId: string;
  /** 16x2 characters, row-major (0-15 top row, 16-31 bottom row). */
  characters: Uint8Array;
  /** Cursor column/row, or -1 when the HD44780 address counter is off-screen. */
  cursorX: number;
  cursorY: number;
  cursor: boolean;
  blink: boolean;
  backlight: boolean;
  displayOn: boolean;
}

export interface Ssd1306State {
  kind: "ssd1306";
  partId: string;
  /** 8 pages x 128 columns; bit 0 is the top row of each page. */
  ram: Uint8Array;
  displayOn: boolean;
  invert: boolean;
  entireOn: boolean;
}

export type DisplayState = Lcd1602State | Ssd1306State;
