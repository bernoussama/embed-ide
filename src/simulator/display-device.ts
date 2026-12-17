import type { DisplayConfig, DisplayKind, DisplayState } from "./display-state.ts";
import type { I2CDevice } from "./i2c.ts";
import { Lcd1602 } from "./lcd1602.ts";
import { Ssd1306 } from "./ssd1306.ts";

/** I2C display device with change tracking and a state snapshot for the UI. */
export interface DisplayDevice extends I2CDevice {
  readonly partId: string;
  readonly kind: DisplayKind;
  consumeDirty(): boolean;
  snapshot(): DisplayState;
}

export function createDisplayDevice(config: DisplayConfig): DisplayDevice {
  if (config.kind === "lcd1602") return new Lcd1602(config.partId, config.address);
  return new Ssd1306(config.partId, config.address);
}
