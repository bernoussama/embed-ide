/**
 * Builds src/simulator/prebuilt/*.hex, the programs behind "Run in Simulator" on an unedited
 * example, with the app's own build code, toolchain image and library versions.
 *
 *   pnpm build:prebuilt-hex [example...]          write the files
 *   pnpm build:prebuilt-hex --check [example...]  fail if a committed file differs from a fresh build
 *   pnpm build:prebuilt-hex --check --shard=1/4   the same for a quarter of the examples
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { createKernel, MemoryFs, type KernelHandle } from "unkernel/node";
import { EXAMPLE_LIBRARIES } from "../src/fs/example-libraries.ts";
import { STARTER_WORKSPACE_ID } from "../src/fs/starter-files.ts";
import { DEFAULT_PROD_IMAGES_BASE_URL } from "../src/kernel/image-base-url.ts";
import { readBuiltHex } from "../src/simulator/build-hex.ts";
import { PREBUILT_FQBN, PREBUILT_SKETCHES } from "../src/simulator/prebuilt.ts";
import { ArduinoCliAdapter } from "../src/toolchain/arduino-cli.ts";
import { installArduinoLibrary } from "../src/toolchain/library-manager.ts";

const CPUS = 4;
const OUTPUT_DIR = path.resolve(import.meta.dirname, "../src/simulator/prebuilt");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: "boolean", default: false },
    shard: { type: "string", default: "1/1" },
  },
});
const { check } = values;
const [shard = 1, shards = 1] = values.shard.split("/").map(Number);
const examples = (positionals.length > 0 ? positionals : [...PREBUILT_SKETCHES.keys()]).filter(
  (_, i) => i % shards === shard - 1,
);
if (examples.length === 0 || examples.some((name) => !PREBUILT_SKETCHES.has(name)))
  throw new Error(`Nothing to build. Examples: ${[...PREBUILT_SKETCHES.keys()].join(", ")}`);

const log = (text: string) => void process.stdout.write(text);

/** The image in public/ when there is one (see build:toolchain), else the public one. */
function image(asset: string): string {
  const local = path.resolve(import.meta.dirname, `../public${asset}`);
  return !check && existsSync(local) ? local : `${DEFAULT_PROD_IMAGES_BASE_URL}${asset}`;
}

async function build(vm: KernelHandle, name: string): Promise<string> {
  for (const library of EXAMPLE_LIBRARIES[name] ?? []) {
    const { unresolvedDeps } = await installArduinoLibrary(vm, { ...library, onLog: log });
    if (unresolvedDeps.length > 0) throw new Error(`Could not install ${unresolvedDeps.join()}`);
  }
  const result = await new ArduinoCliAdapter().compile(vm, {
    projectKey: STARTER_WORKSPACE_ID,
    sketchPath: `/${name}`,
    fqbn: PREBUILT_FQBN,
    cpus: CPUS,
    onLog: log,
  });
  if (!result.simulationHex) throw new Error(`The ${name} build failed.`);
  return (await readBuiltHex(vm, result.simulationHex)).text;
}

const files = new MemoryFs();
for (const [name, sketch] of PREBUILT_SKETCHES) {
  files.mkdirp(`/${name}`);
  files.writeFile(`/${name}/${name}.ino`, sketch);
}
const toolchain = image("/toolchains/arduino-avr-esp32.erofs");
const vm = await createKernel({
  worker: true,
  cpus: CPUS,
  memoryMiB: 2048,
  distro: image("/distros/debian.erofs"),
  disks: [
    toolchain.startsWith("http")
      ? { kind: "http", url: toolchain, readOnly: true, prefetch: false }
      : { kind: "file", path: toolchain, readOnly: true },
  ],
  net: { kind: "net", backend: { kind: "direct" } },
  mounts: { "/workspace": files },
});

const stale: string[] = [];
try {
  const mount = await vm.exec("bash", [
    "-c",
    `set -e
sudo mkdir -p /opt/toolchains /var/cache/embed-ide
sudo chown user:user /var/cache/embed-ide
for dev in /dev/wd*; do
  label=$(sudo dd if="$dev" bs=8 skip=136 count=2 2>/dev/null | tr -d '\\0')
  if [ "$label" = embedtc ]; then sudo mount -t erofs -o ro "$dev" /opt/toolchains; fi
done
test -x /opt/toolchains/bin/arduino-cli`,
  ]);
  if (mount.exitCode !== 0) throw new Error(`Could not mount the toolchain: ${mount.stderr}`);

  mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const name of examples) {
    log(`\n=== ${name} ===\n`);
    const hex = await build(vm, name);
    const file = path.join(OUTPUT_DIR, `${name}.hex`);
    if (!check) writeFileSync(file, hex);
    else if (!existsSync(file) || readFileSync(file, "utf8") !== hex) stale.push(`${name}.hex`);
  }
} finally {
  await vm.stop({ code: 0, reason: "Done" });
}
if (stale.length > 0) {
  log(`\nOut of date: ${stale.join(", ")}. Run \`pnpm build:prebuilt-hex\` and commit.\n`);
  process.exit(1);
}
log(check ? `\nUp to date: ${examples.join(", ")}\n` : `\nWrote ${OUTPUT_DIR}\n`);
