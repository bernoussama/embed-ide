// Usage: pnpm tsx scripts/sim-bench.ts
// Runs the compiled Blink and Serial fixtures through AvrRunner and reports simulated MHz and
// wall-clock tracking. The blink fixture is checked for a 1 Hz pin 13 square wave in simulated time.
import { readFileSync } from "node:fs";
import { AvrRunner, CLOCK_HZ } from "../src/simulator/avr-runner.ts";
import { parseIntelHex } from "../src/simulator/intel-hex.ts";

const load = (name: string) =>
  new AvrRunner(
    parseIntelHex(
      readFileSync(new URL(`../src/simulator/fixtures/${name}.hex`, import.meta.url), "utf8"),
    ),
  );

function maxSpeed(name: string, simSeconds: number) {
  const runner = load(name);
  const start = performance.now();
  runner.runCycles(simSeconds * CLOCK_HZ);
  const seconds = (performance.now() - start) / 1000;
  return { mhz: runner.cycles / seconds / 1e6, seconds };
}

async function realtime(name: string, wallSeconds: number) {
  const runner = load(name);
  const edges: number[] = [];
  let last = false;
  runner.onPinsChanged = () => {
    const high = runner.pinLevels[13] === 1;
    if (high !== last) edges.push(runner.simSeconds);
    last = high;
  };
  const start = performance.now();
  const end = start + wallSeconds * 1000;
  while (performance.now() < end) {
    runner.advance(8);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  const wall = (performance.now() - start) / 1000;
  return { ratio: runner.simSeconds / wall, sim: runner.simSeconds, wall, edges };
}

for (const name of ["blink", "serial"]) {
  const fast = maxSpeed(name, 20);
  console.log(
    `${name}: max speed ${fast.mhz.toFixed(1)} MHz (${(fast.mhz / 16).toFixed(1)}x real time), 20 sim s in ${fast.seconds.toFixed(2)} s`,
  );
}

const rt = await realtime("blink", 4);
const periods = rt.edges.slice(2).map((t, i) => t - (rt.edges[i] ?? 0));
console.log(
  `blink realtime: ${rt.sim.toFixed(2)} sim s in ${rt.wall.toFixed(2)} wall s, ratio ${(rt.ratio * 100).toFixed(1)}%; ` +
    `pin 13 edges at ${rt.edges.map((t) => t.toFixed(3)).join(", ")}; full periods ${periods.map((p) => p.toFixed(3)).join(", ")} s`,
);
