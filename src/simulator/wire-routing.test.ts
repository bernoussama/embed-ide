import { describe, expect, it } from "vite-plus/test";
import {
  OBSTACLE_MARGIN,
  parseWokwiRoute,
  routeWires,
  STUB_LENGTH,
  wirePath,
  type Point,
  type WireRect,
  type WireRequest,
  type WireSide,
} from "./wire-routing.ts";

interface Expanded {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function expand(r: WireRect): Expanded {
  return {
    left: r.x - OBSTACLE_MARGIN,
    top: r.y - OBSTACLE_MARGIN,
    right: r.x + r.width + OBSTACLE_MARGIN,
    bottom: r.y + r.height + OBSTACLE_MARGIN,
  };
}

function orthogonal(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.abs(a.x - b.x) > 1e-6 && Math.abs(a.y - b.y) > 1e-6) return false;
  }
  return true;
}

/** True when an axis-aligned segment enters the open interior of a rectangle. */
function segmentHitsInterior(a: Point, b: Point, r: Expanded): boolean {
  const eps = 1e-6;
  if (Math.abs(a.y - b.y) < eps) {
    if (!(a.y > r.top + eps && a.y < r.bottom - eps)) return false;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    return maxX > r.left + eps && minX < r.right - eps;
  }
  if (!(a.x > r.left + eps && a.x < r.right - eps)) return false;
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return maxY > r.top + eps && minY < r.bottom - eps;
}

function bends(points: readonly Point[]): number {
  let count = 0;
  let prevAxis: "h" | "v" | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const axis = Math.abs(a.x - b.x) < 1e-6 ? "v" : "h";
    if (prevAxis !== null && axis !== prevAxis) count++;
    prevAxis = axis;
  }
  return count;
}

function pinOn(
  rect: WireRect,
  side: WireSide,
  offset: number,
): { x: number; y: number; side: WireSide } {
  if (side === "top") return { x: rect.x + offset, y: rect.y, side };
  if (side === "bottom") return { x: rect.x + offset, y: rect.y + rect.height, side };
  if (side === "left") return { x: rect.x, y: rect.y + offset, side };
  return { x: rect.x + rect.width, y: rect.y + offset, side };
}

const A: WireRect = { x: 0, y: 0, width: 40, height: 60 };
const B: WireRect = { x: 220, y: 0, width: 40, height: 60 };
const MIDDLE: WireRect = { x: 110, y: -40, width: 40, height: 140 };
const obstacles = [A, B, MIDDLE];

describe("wire-routing", () => {
  it("routes orthogonally around obstacles with short stubs", () => {
    const requests: WireRequest[] = [
      { from: pinOn(A, "right", 20), to: pinOn(B, "left", 40), fromObstacle: 0, toObstacle: 1 },
      { from: pinOn(A, "right", 40), to: pinOn(B, "left", 20), fromObstacle: 0, toObstacle: 1 },
      { from: pinOn(A, "bottom", 20), to: pinOn(B, "bottom", 20), fromObstacle: 0, toObstacle: 1 },
      { from: pinOn(A, "top", 20), to: pinOn(MIDDLE, "top", 20), fromObstacle: 0, toObstacle: 2 },
    ];
    const routes = routeWires(requests, obstacles);
    const expanded = obstacles.map(expand);
    routes.forEach((points, wireIndex) => {
      const request = requests[wireIndex]!;
      expect(points.length).toBeGreaterThanOrEqual(2);
      expect(orthogonal(points)).toBe(true);
      expect(points[0]).toEqual({ x: request.from.x, y: request.from.y });
      expect(points.at(-1)).toEqual({ x: request.to.x, y: request.to.y });

      // First and last segments are the stubs out of the pins.
      const first = points[1]!;
      expect(Math.hypot(first.x - request.from.x, first.y - request.from.y)).toBeCloseTo(
        STUB_LENGTH,
        5,
      );
      const beforeLast = points.at(-2)!;
      expect(Math.hypot(beforeLast.x - request.to.x, beforeLast.y - request.to.y)).toBeCloseTo(
        STUB_LENGTH,
        5,
      );

      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!;
        const b = points[i]!;
        const isFirst = i === 1;
        const isLast = i === points.length - 1;
        for (let o = 0; o < expanded.length; o++) {
          if (isFirst && o === request.fromObstacle) continue;
          if (isLast && o === request.toObstacle) continue;
          expect(
            segmentHitsInterior(a, b, expanded[o]!),
            `wire ${wireIndex} segment ${i} crosses obstacle ${o}: ${JSON.stringify([a, b])}`,
          ).toBe(false);
        }
      }
    });
  });

  it("takes a simple few-bend path when pins are slightly offset", () => {
    const requests: WireRequest[] = [
      { from: pinOn(A, "right", 20), to: pinOn(B, "left", 40), fromObstacle: 0, toObstacle: 1 },
    ];
    const [points] = routeWires(requests, [A, B]);
    expect(orthogonal(points!)).toBe(true);
    expect(bends(points!)).toBe(2);
    expect(points!.length).toBeLessThanOrEqual(6);
  });

  it("keeps two parallel wires from overlapping", () => {
    const requests: WireRequest[] = [
      { from: pinOn(A, "right", 25), to: pinOn(B, "left", 25), fromObstacle: 0, toObstacle: 1 },
      { from: pinOn(A, "right", 35), to: pinOn(B, "left", 35), fromObstacle: 0, toObstacle: 1 },
    ];
    // A tall wall forces both wires over the same corridor.
    const wall: WireRect = { x: 110, y: -20, width: 40, height: 300 };
    const [first, second] = routeWires(requests, [A, B, wall]);
    expect(first && second).toBeTruthy();
    expect(orthogonal(first!)).toBe(true);
    expect(orthogonal(second!)).toBe(true);

    const overlaps = (a1: Point, a2: Point, b1: Point, b2: Point) => {
      const eps = 1e-6;
      if (Math.abs(a1.y - a2.y) < eps && Math.abs(b1.y - b2.y) < eps) {
        if (Math.abs(a1.y - b1.y) > eps) return false;
        const lo = Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x));
        const hi = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x));
        return hi - lo > 0.01;
      }
      if (Math.abs(a1.x - a2.x) < eps && Math.abs(b1.x - b2.x) < eps) {
        if (Math.abs(a1.x - b1.x) > eps) return false;
        const lo = Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y));
        const hi = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y));
        return hi - lo > 0.01;
      }
      return false;
    };
    for (let i = 1; i < first!.length; i++) {
      for (let j = 1; j < second!.length; j++) {
        expect(
          overlaps(first![i - 1]!, first![i]!, second![j - 1]!, second![j]!),
          `segments overlap: ${JSON.stringify([first![i - 1], first![i], second![j - 1], second![j]])}`,
        ).toBe(false);
      }
    }
  });

  it("parses Wokwi route hints and keeps their steps at both ends", () => {
    expect(parseWokwiRoute(["v10", "h5", "*", "v-15", "h10"])).toEqual({
      source: [
        { dx: 0, dy: 10 },
        { dx: 5, dy: 0 },
      ],
      // After "*" Wokwi applies instructions in reverse order from the target pin.
      target: [
        { dx: 10, dy: 0 },
        { dx: 0, dy: -15 },
      ],
    });
    expect(parseWokwiRoute(["H-20", "V10"])).toEqual({
      source: [
        { dx: -20, dy: 0 },
        { dx: 0, dy: 10 },
      ],
      target: [],
    });
    for (const bad of [[], ["*"], ["v"], ["x10"], [10], ["v10", "*", "h5", "*"]]) {
      expect(parseWokwiRoute(bad)).toBeNull();
    }

    const from = pinOn(A, "right", 20);
    const to = pinOn(B, "left", 20);
    const [routed] = routeWires(
      [{ from, to, route: ["v10", "h5", "*", "v-15", "h10"] }],
      obstacles,
    );
    expect(orthogonal(routed!)).toBe(true);
    // Hinted steps stay fixed: v10, h5 from the source; h10 then v-15 from the target.
    for (const p of [
      { x: from.x, y: from.y + 10 },
      { x: from.x + 5, y: from.y + 10 },
      { x: to.x + 10, y: to.y },
      { x: to.x + 10, y: to.y - 15 },
    ]) {
      expect(passesThrough(routed!, p)).toBe(true);
    }
    expect(routed![0]).toEqual({ x: from.x, y: from.y });
    expect(routed!.at(-1)).toEqual({ x: to.x, y: to.y });
  });

  it("routes the gap between hinted ends around parts", () => {
    const from = { x: 40, y: 20, side: "right" as const };
    const to = { x: 220, y: 40, side: "left" as const };
    const wall: WireRect = { x: 100, y: -10, width: 40, height: 90 };
    const [routed] = routeWires([{ from, to, route: ["h10"] }], [wall]);
    expect(orthogonal(routed!)).toBe(true);
    expect(passesThrough(routed!, { x: 50, y: 20 })).toBe(true);
    expect(crossesBody(routed!, wall)).toBe(false);
  });
});

/** True when `p` lies on one of the polyline's axis-aligned segments. */
function passesThrough(points: readonly Point[], p: Point): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const onX = Math.min(a.x, b.x) - 1e-6 <= p.x && p.x <= Math.max(a.x, b.x) + 1e-6;
    const onY = Math.min(a.y, b.y) - 1e-6 <= p.y && p.y <= Math.max(a.y, b.y) + 1e-6;
    if (onX && onY && (Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6)) return true;
  }
  return false;
}

/** True when the polyline enters the part body itself (margin excluded). */
function crossesBody(points: readonly Point[], r: WireRect): boolean {
  const body = { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height };
  for (let i = 1; i < points.length; i++) {
    if (segmentHitsInterior(points[i - 1]!, points[i]!, body)) return true;
  }
  return false;
}

describe("routeWires edge cases", () => {
  it("goes around a part even when a stub starts inside its margin", () => {
    const part: WireRect = { x: 60, y: 0, width: 40, height: 60 };
    const [routed] = routeWires(
      [{ from: { x: 40, y: 20, side: "right" }, to: { x: 220, y: 40, side: "left" } }],
      [part],
    );
    expect(orthogonal(routed!)).toBe(true);
    expect(crossesBody(routed!, part)).toBe(false);
  });

  it("stays orthogonal and avoids parts at fractional positions", () => {
    for (const offset of [0.3, 0.2, 0.1234]) {
      const part: WireRect = { x: 32 + offset, y: 0, width: 40, height: 60 };
      const [routed] = routeWires(
        [
          {
            from: { x: 10 + offset, y: 20, side: "right" },
            to: { x: 300, y: 16, side: "left" },
          },
        ],
        [part],
      );
      expect(orthogonal(routed!)).toBe(true);
      expect(crossesBody(routed!, part)).toBe(false);
    }
  });
  it("renders rounded orthogonal paths", () => {
    const d = wirePath([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
    ]);
    expect(d.startsWith("M 0 0")).toBe(true);
    expect(d).toContain("Q 4 0");
    expect(d.endsWith("L 4 4")).toBe(true);
  });

  it("stays fast for 20 wires and 15 parts", () => {
    const parts: WireRect[] = [{ x: 0, y: 0, width: 274, height: 202 }];
    for (let i = 0; i < 7; i++) {
      parts.push({ x: -60 + i * 90, y: -150, width: 60, height: 70 });
      parts.push({ x: -60 + i * 90, y: 290, width: 60, height: 70 });
    }
    const requests: WireRequest[] = [];
    for (let i = 0; i < 20; i++) {
      const p = 1 + (i % 14);
      const part = parts[p]!;
      const topSide = part.y < 0;
      const from = topSide ? pinOn(part, "bottom", 30) : pinOn(part, "top", 30);
      const boardPin = topSide
        ? pinOn(parts[0]!, "top", 20 + ((i * 17) % 230))
        : pinOn(parts[0]!, "bottom", 20 + ((i * 29) % 230));
      requests.push({ from, to: boardPin, fromObstacle: p, toObstacle: 0 });
    }
    // Warm up the JIT, then measure the average of a few runs.
    routeWires(requests, parts);
    const runs = 5;
    const start = performance.now();
    for (let i = 0; i < runs; i++) routeWires(requests, parts);
    const elapsed = (performance.now() - start) / runs;
    // A generous bound for CI noise; locally this is around 1 ms.
    expect(elapsed).toBeLessThan(100);
  });
});
