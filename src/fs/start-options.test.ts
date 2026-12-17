import { describe, expect, it } from "vite-plus/test";
import { matchStartOptions, shouldShowStartScreen } from "./start-options.ts";

const ids = (query: string) => matchStartOptions(query).map((option) => option.id);

describe("matchStartOptions", () => {
  it("returns nothing for an empty or unmatched query", () => {
    expect(ids("")).toEqual([]);
    expect(ids("   ")).toEqual([]);
    expect(ids("a quadcopter drone")).toEqual([]);
  });

  it("ranks options by the number of matching words", () => {
    expect(ids("blink an LED on my ESP32")[0]).toBe("blink-esp32");
    expect(ids("rust on a pico")[0]).toBe("rust-rp2040");
    expect(ids("PlatformIO esp32")[0]).toBe("platformio-esp32");
    expect(ids("debounce a button")[0]).toBe("button-debounce");
    expect(ids("a servo arm")[0]).toBe("servo-sweep");
  });

  it("matches prefixes and plurals, but not short fragments", () => {
    expect(ids("simul")).toContain("simulator-demo");
    expect(ids("buttons")).toEqual(["simulator-demo", "button-debounce"]);
    expect(ids("a")).toEqual([]);
  });
});

describe("shouldShowStartScreen", () => {
  it("shows the start screen on first visit and for the built-in examples", () => {
    expect(shouldShowStartScreen(null)).toBe(true);
    expect(shouldShowStartScreen({ kind: "starter" })).toBe(true);
  });

  it("goes straight to the workbench for a saved project", () => {
    expect(shouldShowStartScreen({ kind: "local", name: "robot" })).toBe(false);
    expect(shouldShowStartScreen({ kind: "imported", id: "imported:1", label: "robot" })).toBe(
      false,
    );
  });
});
