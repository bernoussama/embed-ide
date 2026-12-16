/**
 * Orthogonal wire router for the simulator stage.
 *
 * Each wire leaves its pins through a short stub, then follows an A* path on a sparse Hanan grid
 * built from the expanded obstacle edges, lane offsets, stub ends and an outer boundary. Cost is
 * Manhattan length + a bend penalty + a large obstacle penalty + a reuse penalty for segments
 * already taken by earlier wires. Long wires are routed first; parallel runs prefer neighboring
 * 4 px lanes so they do not sit on top of each other. Wokwi route hints bypass the router.
 */

export type WireSide = "top" | "right" | "bottom" | "left";

export interface Point {
  x: number;
  y: number;
}

export interface WireRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WireEnd extends Point {
  side: WireSide;
}

export interface WireRequest {
  from: WireEnd;
  to: WireEnd;
  /** Index of the obstacle for the part owning the `from` pin (helps clear its own stub margin). */
  fromObstacle?: number;
  /** Index of the obstacle for the part owning the `to` pin. */
  toObstacle?: number;
  /** Wokwi wire placement hints (4th connection element). */
  route?: readonly unknown[];
}

export interface RouteStep {
  dx: number;
  dy: number;
}

/** A parsed Wokwi hint: steps from the source pin and steps applied in order from the target pin. */
export interface ParsedRoute {
  source: RouteStep[];
  target: RouteStep[];
}

export const OBSTACLE_MARGIN = 8;
export const STUB_LENGTH = 14;

const LANE_OFFSET = 4;
const GRID_SPACING = 10;
const BEND_PENALTY = 3 * GRID_SPACING;
const OBSTACLE_PENALTY = 1_000_000;
const REUSE_PENALTY = 60;
const OUTER_PADDING = 36;

interface ExpandedRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const SIDE_DIR: Record<WireSide, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

function expand(rect: WireRect): ExpandedRect {
  return {
    left: rect.x - OBSTACLE_MARGIN,
    top: rect.y - OBSTACLE_MARGIN,
    right: rect.x + rect.width + OBSTACLE_MARGIN,
    bottom: rect.y + rect.height + OBSTACLE_MARGIN,
  };
}

function stubEnd(end: WireEnd): Point {
  const dir = SIDE_DIR[end.side];
  return { x: end.x + dir.x * STUB_LENGTH, y: end.y + dir.y * STUB_LENGTH };
}

function insideInclusive(rect: ExpandedRect, p: Point): boolean {
  return p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom;
}

function sideAxis(side: WireSide): 0 | 1 {
  return side === "left" || side === "right" ? 0 : 1;
}

// Direction codes: 0 = right, 1 = down, 2 = left, 3 = up.
type Direction = 0 | 1 | 2 | 3;

function sideDirection(side: WireSide): Direction {
  if (side === "right") return 0;
  if (side === "bottom") return 1;
  if (side === "left") return 2;
  return 3;
}

function opposite(dir: Direction): Direction {
  return ((dir + 2) % 4) as Direction;
}

function sideAxisFromDir(dir: Direction): 0 | 1 {
  return dir === 0 || dir === 2 ? 0 : 1;
}

function parseStep(raw: unknown): RouteStep | null {
  if (typeof raw !== "string") return null;
  const match = /^([hv])(-?\d+(?:\.\d+)?)$/i.exec(raw.trim());
  if (!match) return null;
  const delta = Number(match[2]);
  if (!Number.isFinite(delta)) return null;
  return match[1]!.toLowerCase() === "h" ? { dx: delta, dy: 0 } : { dx: 0, dy: delta };
}

/**
 * Parses Wokwi route hints: `v10` / `h-20` move 10 px down / 20 px left, and `*` splits the
 * instructions into those measured from the source pin and those measured from the target pin.
 * Wokwi applies the target-side instructions in reverse order, which this returns in
 * application order (starting at the target pin).
 */
export function parseWokwiRoute(route: readonly unknown[]): ParsedRoute | null {
  if (!Array.isArray(route) || route.length === 0) return null;
  let star = -1;
  for (let i = 0; i < route.length; i++) {
    if (route[i] === "*") {
      if (star >= 0) return null;
      star = i;
    }
  }
  const source: RouteStep[] = [];
  const target: RouteStep[] = [];
  for (let i = 0; i < route.length; i++) {
    if (i === star) continue;
    const step = parseStep(route[i]);
    if (!step) return null;
    if (star >= 0 && i > star) target.push(step);
    else source.push(step);
  }
  if (source.length === 0 && target.length === 0) return null;
  target.reverse();
  return { source, target };
}

function addSteps(points: Point[], start: Point, steps: readonly RouteStep[]): Point {
  let cur = start;
  for (const step of steps) {
    cur = { x: cur.x + step.dx, y: cur.y + step.dy };
    const prev = points.at(-1)!;
    if (prev.x !== cur.x || prev.y !== cur.y) points.push(cur);
  }
  return cur;
}

/** Applies parsed hints from both pins and joins the two ends with a single orthogonal elbow. */
export function applyWokwiRoute(from: Point, to: Point, route: ParsedRoute): Point[] {
  const points: Point[] = [{ x: from.x, y: from.y }];
  const sourceEnd = addSteps(points, from, route.source);
  const targetPoints: Point[] = [{ x: to.x, y: to.y }];
  const targetEnd = addSteps(targetPoints, to, route.target);

  const sameX = Math.abs(sourceEnd.x - targetEnd.x) < 1e-6;
  const sameY = Math.abs(sourceEnd.y - targetEnd.y) < 1e-6;
  if (!sameX || !sameY) {
    let horizontalFirst = true;
    const lastTarget = route.target.at(-1);
    const lastSource = route.source.at(-1);
    if (lastTarget) {
      // Arriving vertically matches a vertical last target-side segment; otherwise arrive horizontally.
      horizontalFirst = lastTarget.dx === 0;
    } else if (lastSource) {
      horizontalFirst = lastSource.dx !== 0;
    }
    const corner = horizontalFirst
      ? { x: targetEnd.x, y: sourceEnd.y }
      : { x: sourceEnd.x, y: targetEnd.y };
    if (corner.x !== sourceEnd.x || corner.y !== sourceEnd.y) points.push(corner);
  }
  if (points.at(-1)!.x !== targetEnd.x || points.at(-1)!.y !== targetEnd.y) {
    points.push({ x: targetEnd.x, y: targetEnd.y });
  }
  // Append the target-side polyline in reverse (targetEnd -> ... -> target pin).
  for (let i = targetPoints.length - 2; i >= 0; i--) {
    const p = targetPoints[i]!;
    const last = points.at(-1)!;
    if (last.x !== p.x || last.y !== p.y) points.push(p);
  }
  return simplify(points);
}

/** Removes duplicate and collinear interior points, optionally keeping specific indices. */
function simplify(points: readonly Point[], keep = new Set<number>()): Point[] {
  const out: Array<{ p: Point; forced: boolean }> = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const last = out.at(-1);
    if (last && last.p.x === p.x && last.p.y === p.y) continue;
    const forced = keep.has(i);
    while (out.length >= 2 && !forced && !out.at(-1)!.forced) {
      const prev = out[out.length - 2]!.p;
      const cur = out.at(-1)!.p;
      const sameX = Math.abs(prev.x - cur.x) < 1e-6 && Math.abs(cur.x - p.x) < 1e-6;
      const sameY = Math.abs(prev.y - cur.y) < 1e-6 && Math.abs(cur.y - p.y) < 1e-6;
      if (!sameX && !sameY) break;
      out.pop();
    }
    out.push({ p, forced });
  }
  return out.map((entry) => entry.p);
}

function uniqueSorted(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const value of sorted) {
    if (out.length === 0 || Math.abs(value - out.at(-1)!) > 1e-6) out.push(value);
  }
  return out;
}

function lowerBound(values: readonly number[], target: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function indexOfCoord(values: readonly number[], target: number): number {
  const i = lowerBound(values, target);
  if (i >= values.length || Math.abs(values[i]! - target) > 1e-3) return -1;
  return i;
}

interface Grid {
  xs: number[];
  ys: number[];
  nx: number;
  ny: number;
  blockedH: Uint8Array;
  blockedV: Uint8Array;
}

function edgeKeyH(nx: number, ix: number, iy: number): number {
  return iy * (nx - 1) + ix;
}

function edgeKeyV(nx: number, ix: number, iy: number): number {
  return iy * nx + ix;
}

function buildGrid(
  auto: readonly { fromEnd: WireEnd; toEnd: WireEnd }[],
  expanded: readonly ExpandedRect[],
): Grid {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const rect of expanded) {
    xs.push(rect.left, rect.left - LANE_OFFSET, rect.right, rect.right + LANE_OFFSET);
    ys.push(rect.top, rect.top - LANE_OFFSET, rect.bottom, rect.bottom + LANE_OFFSET);
  }
  for (const wire of auto) {
    for (const end of [wire.fromEnd, wire.toEnd]) {
      const s = stubEnd(end);
      xs.push(s.x);
      ys.push(s.y);
      if (sideAxis(end.side) === 1) {
        // Vertical stub: parallel wires need horizontal lanes beside its x.
        xs.push(s.x - LANE_OFFSET, s.x + LANE_OFFSET);
      } else {
        // Horizontal stub: parallel wires need vertical lanes above/below its y.
        ys.push(s.y - LANE_OFFSET, s.y + LANE_OFFSET);
      }
    }
  }
  const minX = Math.min(...xs) - OUTER_PADDING;
  const maxX = Math.max(...xs) + OUTER_PADDING;
  const minY = Math.min(...ys) - OUTER_PADDING;
  const maxY = Math.max(...ys) + OUTER_PADDING;
  xs.push(minX - LANE_OFFSET, minX, maxX, maxX + LANE_OFFSET);
  ys.push(minY - LANE_OFFSET, minY, maxY, maxY + LANE_OFFSET);

  const gridXs = uniqueSorted(xs);
  const gridYs = uniqueSorted(ys);
  const nx = gridXs.length;
  const ny = gridYs.length;
  const blockedH = new Uint8Array(ny * Math.max(0, nx - 1));
  const blockedV = new Uint8Array(Math.max(0, ny - 1) * nx);

  for (const rect of expanded) {
    const xLeft = indexOfCoord(gridXs, rect.left);
    const xRight = indexOfCoord(gridXs, rect.right);
    const yTop = indexOfCoord(gridYs, rect.top);
    const yBottom = indexOfCoord(gridYs, rect.bottom);
    if (xLeft < 0 || xRight < 0 || yTop < 0 || yBottom < 0) continue;
    // Horizontal edges crossing the rectangle interior.
    for (let iy = yTop + 1; iy < yBottom; iy++) {
      for (let ix = xLeft; ix < xRight; ix++) blockedH[edgeKeyH(nx, ix, iy)] = 1;
    }
    // Vertical edges crossing the rectangle interior.
    for (let ix = xLeft + 1; ix < xRight; ix++) {
      for (let iy = yTop; iy < yBottom; iy++) blockedV[edgeKeyV(nx, ix, iy)] = 1;
    }
  }
  return { xs: gridXs, ys: gridYs, nx, ny, blockedH, blockedV };
}

interface ExemptRange {
  axis: 0 | 1;
  fixed: number;
  from: number;
  to: number;
}

/** Edges along a pin's stub ray that may pass through its own expanded obstacle margin. */
function stubRayRange(
  end: WireEnd,
  ownObstacle: ExpandedRect | undefined,
  grid: Grid,
): ExemptRange | null {
  if (!ownObstacle) return null;
  const s = stubEnd(end);
  if (!insideInclusive(ownObstacle, s)) return null;
  const dir = SIDE_DIR[end.side];
  if (dir.x !== 0) {
    const fixed = indexOfCoord(grid.ys, s.y);
    const startX = indexOfCoord(grid.xs, s.x);
    const boundaryX = indexOfCoord(grid.xs, dir.x > 0 ? ownObstacle.right : ownObstacle.left);
    if (fixed < 0 || startX < 0 || boundaryX < 0) return null;
    return {
      axis: 0,
      fixed,
      from: Math.min(startX, boundaryX),
      to: Math.max(startX, boundaryX),
    };
  }
  const fixed = indexOfCoord(grid.xs, s.x);
  const startY = indexOfCoord(grid.ys, s.y);
  const boundaryY = indexOfCoord(grid.ys, dir.y > 0 ? ownObstacle.bottom : ownObstacle.top);
  if (fixed < 0 || startY < 0 || boundaryY < 0) return null;
  return {
    axis: 1,
    fixed,
    from: Math.min(startY, boundaryY),
    to: Math.max(startY, boundaryY),
  };
}

function isExempt(
  ranges: readonly ExemptRange[],
  axis: 0 | 1,
  fixed: number,
  edgeIndex: number,
): boolean {
  for (const range of ranges) {
    if (
      range.axis === axis &&
      range.fixed === fixed &&
      edgeIndex >= range.from &&
      edgeIndex < range.to
    ) {
      return true;
    }
  }
  return false;
}

interface AStarContext {
  grid: Grid;
  usedH: Uint8Array;
  usedV: Uint8Array;
  gScore: Float64Array;
  fScore: Float64Array;
  cameFrom: Int32Array;
  closed: Uint8Array;
  heapState: number[];
  heapCost: number[];
}

function createAStarContext(grid: Grid): AStarContext {
  const states = grid.nx * grid.ny * 2;
  return {
    grid,
    usedH: new Uint8Array(grid.ny * Math.max(0, grid.nx - 1)),
    usedV: new Uint8Array(Math.max(0, grid.ny - 1) * grid.nx),
    gScore: new Float64Array(states),
    fScore: new Float64Array(states),
    cameFrom: new Int32Array(states),
    closed: new Uint8Array(states),
    heapState: [],
    heapCost: [],
  };
}

function heapPush(ctx: AStarContext, state: number, cost: number): void {
  const states = ctx.heapState;
  const costs = ctx.heapCost;
  let i = states.length;
  states.push(state);
  costs.push(cost);
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (costs[parent]! <= cost) break;
    states[i] = states[parent]!;
    costs[i] = costs[parent]!;
    i = parent;
  }
  states[i] = state;
  costs[i] = cost;
}

function heapPop(ctx: AStarContext): { state: number; cost: number } | null {
  const states = ctx.heapState;
  const costs = ctx.heapCost;
  if (states.length === 0) return null;
  const topState = states[0]!;
  const topCost = costs[0]!;
  const lastState = states.pop()!;
  const lastCost = costs.pop()!;
  if (states.length > 0) {
    let i = 0;
    const n = states.length;
    while (true) {
      let child = i * 2 + 1;
      if (child >= n) break;
      const right = child + 1;
      if (right < n && costs[right]! < costs[child]!) child = right;
      if (costs[child]! >= lastCost) break;
      states[i] = states[child]!;
      costs[i] = costs[child]!;
      i = child;
    }
    states[i] = lastState;
    costs[i] = lastCost;
  }
  return { state: topState, cost: topCost };
}

function routeAutoWire(
  ctx: AStarContext,
  fromEnd: WireEnd,
  toEnd: WireEnd,
  exempt: readonly ExemptRange[],
): Point[] {
  const { grid } = ctx;
  const { xs, ys, nx, ny, blockedH, blockedV } = grid;
  const fromStub = stubEnd(fromEnd);
  const toStub = stubEnd(toEnd);
  const startIx = indexOfCoord(xs, fromStub.x);
  const startIy = indexOfCoord(ys, fromStub.y);
  const targetIx = indexOfCoord(xs, toStub.x);
  const targetIy = indexOfCoord(ys, toStub.y);
  const startNode = startIy * nx + startIx;
  const targetNode = targetIy * nx + targetIx;

  const points: Point[] = [{ x: fromEnd.x, y: fromEnd.y }, fromStub];
  if (startNode === targetNode) {
    points.push({ x: toEnd.x, y: toEnd.y });
    return simplify(points);
  }

  ctx.gScore.fill(Infinity);
  ctx.fScore.fill(Infinity);
  ctx.cameFrom.fill(-1);
  ctx.closed.fill(0);
  ctx.heapState.length = 0;
  ctx.heapCost.length = 0;

  const targetX = xs[targetIx]!;
  const targetY = ys[targetIy]!;
  const heuristic = (ix: number, iy: number) =>
    Math.abs(xs[ix]! - targetX) + Math.abs(ys[iy]! - targetY);

  // States track the travel axis (0 = horizontal, 1 = vertical); reverse moves are penalized
  // explicitly at the two stub ends so a wire never doubles back over its own stub.
  const startDir = sideDirection(fromEnd.side);
  const targetOut = sideDirection(toEnd.side);
  const startState = startNode * 2 + sideAxis(fromEnd.side);
  ctx.gScore[startState] = 0;
  heapPush(ctx, startState, heuristic(startIx, startIy));

  const relax = (
    dir: Direction,
    nextIx: number,
    nextIy: number,
    length: number,
    blocked: boolean,
    used: boolean,
    edgeFixed: number,
    edgeIndex: number,
    prevState: number,
    prevCost: number,
  ): void => {
    const nextNode = nextIy * nx + nextIx;
    const nextAxis = sideAxisFromDir(dir);
    const nextState = nextNode * 2 + nextAxis;
    if (ctx.closed[nextState]) return;
    let cost = prevCost + length;
    if (nextAxis !== (prevState & 1)) cost += BEND_PENALTY;
    const fromStart = prevState >> 1 === startNode;
    if (
      (fromStart && dir === opposite(startDir)) ||
      (nextNode === targetNode && dir === targetOut)
    ) {
      cost += BEND_PENALTY * 4;
    }
    if (blocked && !isExempt(exempt, nextAxis, edgeFixed, edgeIndex)) {
      cost += OBSTACLE_PENALTY;
    }
    if (used) cost += REUSE_PENALTY;
    if (cost < ctx.gScore[nextState]!) {
      ctx.gScore[nextState] = cost;
      const f = cost + heuristic(nextIx, nextIy);
      ctx.fScore[nextState] = f;
      ctx.cameFrom[nextState] = prevState;
      heapPush(ctx, nextState, f);
    }
  };

  let goalState = -1;
  while (true) {
    const entry = heapPop(ctx);
    if (!entry) break;
    const state = entry.state;
    if (entry.cost > ctx.fScore[state]! + 1e-9) continue;
    if (ctx.closed[state]) continue;
    ctx.closed[state] = 1;
    const node = state >> 1;
    if (node === targetNode) {
      goalState = state;
      break;
    }
    const ix = node % nx;
    const iy = (node - ix) / nx;
    const prevCost = ctx.gScore[state]!;

    if (ix > 0) {
      const length = xs[ix]! - xs[ix - 1]!;
      const edgeIndex = edgeKeyH(nx, ix - 1, iy);
      relax(
        2,
        ix - 1,
        iy,
        length,
        blockedH[edgeIndex] === 1,
        ctx.usedH[edgeIndex] === 1,
        iy,
        ix - 1,
        state,
        prevCost,
      );
    }
    if (ix < nx - 1) {
      const length = xs[ix + 1]! - xs[ix]!;
      const edgeIndex = edgeKeyH(nx, ix, iy);
      relax(
        0,
        ix + 1,
        iy,
        length,
        blockedH[edgeIndex] === 1,
        ctx.usedH[edgeIndex] === 1,
        iy,
        ix,
        state,
        prevCost,
      );
    }
    if (iy > 0) {
      const length = ys[iy]! - ys[iy - 1]!;
      const edgeIndex = edgeKeyV(nx, ix, iy - 1);
      relax(
        3,
        ix,
        iy - 1,
        length,
        blockedV[edgeIndex] === 1,
        ctx.usedV[edgeIndex] === 1,
        ix,
        iy - 1,
        state,
        prevCost,
      );
    }
    if (iy < ny - 1) {
      const length = ys[iy + 1]! - ys[iy]!;
      const edgeIndex = edgeKeyV(nx, ix, iy);
      relax(
        1,
        ix,
        iy + 1,
        length,
        blockedV[edgeIndex] === 1,
        ctx.usedV[edgeIndex] === 1,
        ix,
        iy,
        state,
        prevCost,
      );
    }
  }

  if (goalState < 0) {
    // Should be unreachable thanks to the outer boundary; fall back to a simple elbow.
    points.push({ x: toStub.x, y: toEnd.y }, { x: toEnd.x, y: toEnd.y });
    return simplify(points);
  }

  const nodePath: number[] = [];
  let state = goalState;
  while (state >= 0) {
    nodePath.push(state >> 1);
    state = ctx.cameFrom[state]!;
  }
  nodePath.reverse();

  for (let i = 1; i < nodePath.length; i++) {
    const a = nodePath[i - 1]!;
    const b = nodePath[i]!;
    const ax = a % nx;
    const ay = (a - ax) / nx;
    const bx = b % nx;
    const by = (b - bx) / nx;
    if (ay === by) {
      const ix = Math.min(ax, bx);
      ctx.usedH[edgeKeyH(nx, ix, ay)] = 1;
    } else {
      const iy = Math.min(ay, by);
      ctx.usedV[edgeKeyV(nx, ax, iy)] = 1;
    }
  }

  for (let i = 0; i < nodePath.length; i++) {
    const node = nodePath[i]!;
    const ix = node % nx;
    const iy = (node - ix) / nx;
    const p = { x: xs[ix]!, y: ys[iy]! };
    const last = points.at(-1)!;
    if (last.x !== p.x || last.y !== p.y) points.push(p);
  }
  const targetPin = { x: toEnd.x, y: toEnd.y };
  const last = points.at(-1)!;
  if (last.x !== targetPin.x || last.y !== targetPin.y) points.push(targetPin);

  // Keep the stub vertices even when the following grid segment continues in the same direction.
  const stubIndex = 1;
  const targetStubIndex = points.length - 2;
  return simplify(points, new Set([stubIndex, targetStubIndex]));
}

function findContainingObstacle(
  p: Point,
  expanded: readonly ExpandedRect[],
  raw: readonly WireRect[],
): number | undefined {
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i]!;
    if (p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height) return i;
  }
  for (let i = 0; i < expanded.length; i++) {
    if (insideInclusive(expanded[i]!, p)) return i;
  }
  return undefined;
}

/**
 * Routes each wire orthogonally around the part boxes. Hints replace auto-routing when valid.
 * Returns one polyline per request, in request order.
 */
export function routeWires(
  requests: readonly WireRequest[],
  obstacles: readonly WireRect[],
): Point[][] {
  const expanded = obstacles.map(expand);
  const out: Point[][] = Array.from({ length: requests.length }, () => []);

  const auto: Array<{
    index: number;
    from: WireEnd;
    to: WireEnd;
    fromEnd: WireEnd;
    toEnd: WireEnd;
  }> = [];

  for (let i = 0; i < requests.length; i++) {
    const request = requests[i]!;
    const parsed =
      request.route && request.route.length > 0 ? parseWokwiRoute(request.route) : null;
    if (parsed) {
      out[i] = applyWokwiRoute(request.from, request.to, parsed);
      continue;
    }
    auto.push({
      index: i,
      from: request.from,
      to: request.to,
      fromEnd: request.from,
      toEnd: request.to,
    });
  }
  if (auto.length === 0) return out;

  const grid = buildGrid(
    auto.map((w) => ({ fromEnd: w.fromEnd, toEnd: w.toEnd })),
    expanded,
  );
  const ctx = createAStarContext(grid);

  // Longest first: long wires get the straight paths, short ones bend around them.
  const order = [...auto].sort((a, b) => {
    const da = Math.abs(a.from.x - a.to.x) + Math.abs(a.from.y - a.to.y);
    const db = Math.abs(b.from.x - b.to.x) + Math.abs(b.from.y - b.to.y);
    return db - da || a.index - b.index;
  });

  for (const wire of order) {
    const fromRequest = requests[wire.index]!;
    const fromObstacleIdx =
      fromRequest.fromObstacle ?? findContainingObstacle(wire.from, expanded, obstacles);
    const toObstacleIdx =
      fromRequest.toObstacle ?? findContainingObstacle(wire.to, expanded, obstacles);
    const exempt: ExemptRange[] = [];
    const fromRange = stubRayRange(wire.from, expanded[fromObstacleIdx ?? -1], grid);
    if (fromRange) exempt.push(fromRange);
    const toRange = stubRayRange(wire.to, expanded[toObstacleIdx ?? -1], grid);
    if (toRange) exempt.push(toRange);
    out[wire.index] = routeAutoWire(ctx, wire.from, wire.to, exempt);
  }

  return out;
}

/** Converts an orthogonal polyline into an SVG path with rounded corners (~4 px, clamped). */
export function wirePath(points: readonly Point[], radius = 4): string {
  if (points.length === 0) return "";
  const fmt = (n: number) => Number(n.toFixed(2));
  const first = points[0]!;
  if (points.length === 1) return `M ${fmt(first.x)} ${fmt(first.y)}`;
  let d = `M ${fmt(first.x)} ${fmt(first.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    const next = points[i + 1]!;
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
    if (inLen < 1e-6 || outLen < 1e-6) continue;
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const inX = cur.x + ((prev.x - cur.x) / inLen) * r;
    const inY = cur.y + ((prev.y - cur.y) / inLen) * r;
    const outX = cur.x + ((next.x - cur.x) / outLen) * r;
    const outY = cur.y + ((next.y - cur.y) / outLen) * r;
    d += ` L ${fmt(inX)} ${fmt(inY)} Q ${fmt(cur.x)} ${fmt(cur.y)} ${fmt(outX)} ${fmt(outY)}`;
  }
  const last = points.at(-1)!;
  d += ` L ${fmt(last.x)} ${fmt(last.y)}`;
  return d;
}
