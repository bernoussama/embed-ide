import { describe, expect, it } from "vite-plus/test";
import { formatStarCount } from "./GitHubStarButton";

describe("formatStarCount", () => {
  it("abbreviates thousands without rounding up", () => {
    expect(formatStarCount(0)).toBe("0");
    expect(formatStarCount(999)).toBe("999");
    expect(formatStarCount(1000)).toBe("1k");
    expect(formatStarCount(1149)).toBe("1.1k");
    expect(formatStarCount(1999)).toBe("1.9k");
    expect(formatStarCount(12_400)).toBe("12k");
  });
});
