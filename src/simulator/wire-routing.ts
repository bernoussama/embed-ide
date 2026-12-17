/**
 * Orthogonal wire router for the simulator stage.
 *
 * Each wire leaves its pins through a short stub, then follows an A* path on a sparse Hanan grid
 * built from part edges, their clearance margins, lane offsets, stub ends and an outer boundary.
 * Cost is Manhattan length + a bend penalty + a per-pixel cost inside a part's clearance margin
 * + a prohibitive penalty for crossing a part body + a reuse penalty for segments already taken
 * by earlier wires. Long wires are routed first; parallel runs prefer neighboring 4 px lanes so
 * they do not sit on top of each other. Wokwi route hints fix the wire's first and last steps;
 * the gap between them is routed like any other wire.
 *
 * All grid coordinates are quantized to 1/100 px so lookups match exactly.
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

/** A routing endpoint; `stub` overrides STUB_LENGTH (0 for the end of a hinted segment). */
interface RouteEnd extends WireEnd {
  stub?: number;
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
/** Crossing a part body: only taken when no other path exists. */
const BODY_PENALTY = 1_000_000;
/** Per pixel travelled inside a part's clearance margin: allowed when space is tight. */
const MARGIN_COST_PER_PX = 20;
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

/** Quantizes a coordinate so grid lines and lookups agree despite float noise. */
function q(value: number): number {
  return Math.round(value * 100) / 100;
}

function body(rect: WireRect): ExpandedRect {
  return {
    left: q(rect.x),
    top: q(rect.y),
    right: q(rect.x + rect.width),
    bottom: q(rect.y + rect.height),
  };
}

function expand(rect: WireRect): ExpandedRect {
  return {
    left: q(rect.x - OBSTACLE_MARGIN),
    top: q(rect.y - OBSTACLE_MARGIN),
    right: q(rect.x + rect.width + OBSTACLE_MARGIN),
    bottom: q(rect.y + rect.height + OBSTACLE_MARGIN),
  };
}

function stubEnd(end: RouteEnd): Point {
  const dir = SIDE_DIR[end.side];
  const length = end.stub ?? STUB_LENGTH;
  return { x: q(end.x + dir.x * length), y: q(end.y + dir.y * length) };
}

function stepSide(step: RouteStep): WireSide {
  if (step.dx > 0) return "right";
  if (step.dx < 0) return "left";
  return step.dy > 0 ? "bottom" : "top";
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
  // Check both neighbors of the insertion point: uniqueSorted may have kept the smaller twin.
  for (const j of [i, i - 1]) {
    if (j >= 0 && j < values.length && Math.abs(values[j]! - target) < 1e-6) return j;
  }
  return -1;
}

interface Grid {
  xs: number[];
  ys: number[];
  nx: number;
  ny: number;
  /** Per edge: 0 free, 1 inside a clearance margin, 2 inside a part body. */
  blockedH: Uint8Array;
  blockedV: Uint8Array;
}

const MARGIN = 1;
const BODY = 2;

function edgeKeyH(nx: number, ix: number, iy: number): number {
  return iy * (nx - 1) + ix;
}

function edgeKeyV(nx: number, ix: number, iy: number): number {
  return iy * nx + ix;
}

function buildGrid(
  auto: readonly { fromEnd: RouteEnd; toEnd: RouteEnd }[],
  expanded: readonly ExpandedRect[],
  bodies: readonly ExpandedRect[],
): Grid {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const rect of expanded) {
    xs.push(rect.left, q(rect.left - LANE_OFFSET), rect.right, q(rect.right + LANE_OFFSET));
    ys.push(rect.top, q(rect.top - LANE_OFFSET), rect.bottom, q(rect.bottom + LANE_OFFSET));
  }
  for (const rect of bodies) {
    xs.push(rect.left, rect.right);
    ys.push(rect.top, rect.bottom);
  }
  for (const wire of auto) {
    for (const end of [wire.fromEnd, wire.toEnd]) {
      const s = stubEnd(end);
      xs.push(s.x);
      ys.push(s.y);
      if (sideAxis(end.side) === 1) {
        // Vertical stub: parallel wires need horizontal lanes beside its x.
        xs.push(q(s.x - LANE_OFFSET), q(s.x + LANE_OFFSET));
      } else {
        // Horizontal stub: parallel wires need vertical lanes above/below its y.
        ys.push(q(s.y - LANE_OFFSET), q(s.y + LANE_OFFSET));
      }
    }
  }
  const minX = q(Math.min(...xs) - OUTER_PADDING);
  const maxX = q(Math.max(...xs) + OUTER_PADDING);
  const minY = q(Math.min(...ys) - OUTER_PADDING);
  const maxY = q(Math.max(...ys) + OUTER_PADDING);
  xs.push(q(minX - LANE_OFFSET), minX, maxX, q(maxX + LANE_OFFSET));
  ys.push(q(minY - LANE_OFFSET), minY, maxY, q(maxY + LANE_OFFSET));

  const gridXs = uniqueSorted(xs);
  const gridYs = uniqueSorted(ys);
  const nx = gridXs.length;
  const ny = gridYs.length;
  const blockedH = new Uint8Array(ny * Math.max(0, nx - 1));
  const blockedV = new Uint8Array(Math.max(0, ny - 1) * nx);

  const mark = (rect: ExpandedRect, level: number) => {
    const xLeft = indexOfCoord(gridXs, rect.left);
    const xRight = indexOfCoord(gridXs, rect.right);
    const yTop = indexOfCoord(gridYs, rect.top);
    const yBottom = indexOfCoord(gridYs, rect.bottom);
    if (xLeft < 0 || xRight < 0 || yTop < 0 || yBottom < 0) return;
    // Horizontal edges crossing the rectangle interior.
    for (let iy = yTop + 1; iy < yBottom; iy++) {
      for (let ix = xLeft; ix < xRight; ix++) {
        const key = edgeKeyH(nx, ix, iy);
        blockedH[key] = Math.max(blockedH[key]!, level);
      }
    }
    // Vertical edges crossing the rectangle interior.
    for (let ix = xLeft + 1; ix < xRight; ix++) {
      for (let iy = yTop; iy < yBottom; iy++) {
        const key = edgeKeyV(nx, ix, iy);
        blockedV[key] = Math.max(blockedV[key]!, level);
      }
    }
  };
  for (const rect of expanded) mark(rect, MARGIN);
  for (const rect of bodies) mark(rect, BODY);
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
  end: RouteEnd,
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
  fromEnd: RouteEnd,
  toEnd: RouteEnd,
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
  const points: Point[] = [{ x: fromEnd.x, y: fromEnd.y }, fromStub];
  if (startIx < 0 || startIy < 0 || targetIx < 0 || targetIy < 0) {
    // Should be unreachable: every stub end is a grid line. Keep the wire orthogonal anyway.
    points.push({ x: toStub.x, y: fromStub.y }, toStub, { x: toEnd.x, y: toEnd.y });
    return simplify(points);
  }
  const startNode = startIy * nx + startIx;
  const targetNode = targetIy * nx + targetIx;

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
    blocked: number,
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
      cost += blocked === BODY ? BODY_PENALTY : MARGIN_COST_PER_PX * length;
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
        blockedH[edgeIndex]!,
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
        blockedH[edgeIndex]!,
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
        blockedV[edgeIndex]!,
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
        blockedV[edgeIndex]!,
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
    points.push({ x: toStub.x, y: fromStub.y }, toStub, { x: toEnd.x, y: toEnd.y });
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
 * Routes each wire orthogonally around the part boxes. Valid Wokwi hints fix the first steps from
 * each pin; the rest of the wire is routed. Returns one polyline per request, in request order.
 */
export function routeWires(
  requests: readonly WireRequest[],
  obstacles: readonly WireRect[],
): Point[][] {
  const expanded = obstacles.map(expand);
  const bodies = obstacles.map(body);
  const out: Point[][] = Array.from({ length: requests.length }, () => []);

  // Each job routes fromEnd -> toEnd; `head`/`tail` are fixed hinted polylines around it.
  const jobs: Array<{
    index: number;
    fromEnd: RouteEnd;
    toEnd: RouteEnd;
    head: Point[];
    tail: Point[];
    /** Real pins at the job's ends (not the end of a hinted segment), for stub exemptions. */
    fromPin: boolean;
    toPin: boolean;
  }> = [];

  for (let i = 0; i < requests.length; i++) {
    const request = requests[i]!;
    const parsed =
      request.route && request.route.length > 0 ? parseWokwiRoute(request.route) : null;
    const head: Point[] = [{ x: request.from.x, y: request.from.y }];
    const tail: Point[] = [{ x: request.to.x, y: request.to.y }];
    let fromEnd: RouteEnd = request.from;
    let toEnd: RouteEnd = request.to;
    if (parsed && parsed.source.length > 0) {
      const end = addSteps(head, request.from, parsed.source);
      fromEnd = { x: q(end.x), y: q(end.y), side: stepSide(parsed.source.at(-1)!), stub: 0 };
    }
    if (parsed && parsed.target.length > 0) {
      const end = addSteps(tail, request.to, parsed.target);
      toEnd = { x: q(end.x), y: q(end.y), side: stepSide(parsed.target.at(-1)!), stub: 0 };
    }
    tail.reverse();
    jobs.push({
      index: i,
      fromEnd,
      toEnd,
      head,
      tail,
      fromPin: fromEnd === request.from,
      toPin: toEnd === request.to,
    });
  }
  if (jobs.length === 0) return out;

  const grid = buildGrid(jobs, expanded, bodies);
  const ctx = createAStarContext(grid);

  // Longest first: long wires get the straight paths, short ones bend around them.
  const order = [...jobs].sort((a, b) => {
    const da = Math.abs(a.fromEnd.x - a.toEnd.x) + Math.abs(a.fromEnd.y - a.toEnd.y);
    const db = Math.abs(b.fromEnd.x - b.toEnd.x) + Math.abs(b.fromEnd.y - b.toEnd.y);
    return db - da || a.index - b.index;
  });

  for (const job of order) {
    const request = requests[job.index]!;
    const exempt: ExemptRange[] = [];
    if (job.fromPin) {
      const own = request.fromObstacle ?? findContainingObstacle(request.from, expanded, obstacles);
      const range = stubRayRange(job.fromEnd, expanded[own ?? -1], grid);
      if (range) exempt.push(range);
    }
    if (job.toPin) {
      const own = request.toObstacle ?? findContainingObstacle(request.to, expanded, obstacles);
      const range = stubRayRange(job.toEnd, expanded[own ?? -1], grid);
      if (range) exempt.push(range);
    }
    const middle = routeAutoWire(ctx, job.fromEnd, job.toEnd, exempt);
    if (job.head.length === 1 && job.tail.length === 1) {
      out[job.index] = middle;
      continue;
    }
    out[job.index] = simplify([...job.head, ...middle.slice(1, -1), ...job.tail]);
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
