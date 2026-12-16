import { describe, expect, it } from "vite-plus/test";
import { I2CBus, parseI2CAddress, type I2CDevice, type TWICompleter } from "./i2c.ts";

function stubBus() {
  const calls: Array<[string, ...unknown[]]> = [];
  const twi: TWICompleter = {
    completeStart: () => calls.push(["start"]),
    completeStop: () => calls.push(["stop"]),
    completeConnect: (ack) => calls.push(["connect", ack]),
    completeWrite: (ack) => calls.push(["write", ack]),
    completeRead: (value) => calls.push(["read", value]),
  };
  return { bus: new I2CBus(twi), calls };
}

describe("I2CBus", () => {
  it("routes writes to the addressed device and NACKs unknown addresses", () => {
    const { bus, calls } = stubBus();
    const received: number[] = [];
    const device: I2CDevice = {
      address: 0x3c,
      writeByte: (value) => {
        received.push(value);
        return true;
      },
    };
    bus.setDevices([device]);

    bus.start();
    bus.connectToSlave(0x3c, true);
    bus.writeByte(0xaf);
    bus.stop();
    expect(received).toEqual([0xaf]);
    expect(calls).toEqual([
      ["start"],
      ["connect", true],
      ["write", true],
      ["stop"],
    ]);

    calls.length = 0;
    bus.start();
    bus.connectToSlave(0x27, true);
    bus.writeByte(0x01);
    expect(calls).toEqual([
      ["start"],
      ["connect", false],
      ["write", false],
    ]);
  });

  it("reads from devices and falls back to 0xff when nothing answers", () => {
    const { bus, calls } = stubBus();
    bus.setDevices([
      {
        address: 0x20,
        writeByte: () => true,
        readByte: () => 0x5a,
      },
    ]);
    bus.start();
    bus.connectToSlave(0x20, false);
    bus.readByte();
    expect(calls).toEqual([
      ["start"],
      ["connect", true],
      ["read", 0x5a],
    ]);

    calls.length = 0;
    bus.start();
    bus.connectToSlave(0x21, false);
    bus.readByte();
    expect(calls).toEqual([
      ["start"],
      ["connect", false],
      ["read", 0xff],
    ]);
  });

  it("parses hex or decimal diagram addresses with safe defaults", () => {
    expect(parseI2CAddress("0x27", 0x3c)).toBe(0x27);
    expect(parseI2CAddress(" 60 ", 0x27)).toBe(60);
    expect(parseI2CAddress(undefined, 0x3c)).toBe(0x3c);
    expect(parseI2CAddress("bogus", 0x27)).toBe(0x27);
    expect(parseI2CAddress("0x00", 0x27)).toBe(0x27);
  });
});
