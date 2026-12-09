import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRp2040ZeroStarterFiles } from "../src/fs/rp2040-zero-starter.ts";
import {
  RP2040_RUST_ASSET,
  RP2040_RUST_DIR,
  RP2040_RUST_HOST,
  RP2040_RUST_TARGET,
  RP2040_RUST_VERSION,
} from "../src/toolchain/rp2040-rust.ts";

const HOST_TOOLS_TARGET = "aarch64-unknown-linux-musl";
const cache = path.resolve("tmp/rp2040-rust");
mkdirSync(cache, { recursive: true });
const work = mkdtempSync(path.join(tmpdir(), "embed-ide-rp2040-rust-"));
const stage = path.join(work, "stage");

function run(cmd: string, args: string[], cwd?: string) {
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
}

try {
  mkdirSync(stage);
  for (const [component, target] of [
    ["rustc", RP2040_RUST_HOST],
    ["cargo", RP2040_RUST_HOST],
    ["rust-std", RP2040_RUST_HOST],
    ["rust-std", RP2040_RUST_TARGET],
  ]) {
    const name = `${component}-${RP2040_RUST_VERSION}-${target}`;
    const archive = `${name}.tar.xz`;
    for (const file of [archive, `${archive}.sha256`]) {
      if (existsSync(path.join(cache, file))) continue;
      run(
        "curl",
        [
          "--fail",
          "--silent",
          "--show-error",
          "--location",
          "--retry",
          "2",
          "--output",
          `${file}.partial`,
          `https://static.rust-lang.org/dist/${file}`,
        ],
        cache,
      );
      renameSync(path.join(cache, `${file}.partial`), path.join(cache, file));
    }
    run("sha256sum", ["--check", `${archive}.sha256`], cache);
    run("tar", ["-xJf", path.join(cache, archive), "-C", work]);
    run("bash", [path.join(work, name, "install.sh"), `--prefix=${stage}`, "--disable-ldconfig"]);
    rmSync(path.join(work, name), { recursive: true });
  }

  run("rustup", [
    "toolchain",
    "install",
    RP2040_RUST_VERSION,
    "--profile",
    "minimal",
    "--target",
    HOST_TOOLS_TARGET,
  ]);
  const hostTools = path.join(cache, "converter");
  for (const [name, version] of [
    ["elf2uf2-rs", "2.2.0"],
    ["flip-link", "0.1.12"],
  ] as const) {
    execFileSync(
      "cargo",
      [
        `+${RP2040_RUST_VERSION}`,
        "install",
        "--locked",
        "--version",
        version,
        "--target",
        HOST_TOOLS_TARGET,
        "--root",
        hostTools,
        name,
      ],
      {
        stdio: "inherit",
        env: { ...process.env, CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER: "rust-lld" },
      },
    );
    cpSync(path.join(hostTools, "bin", name), path.join(stage, "bin", name));
  }

  const project = path.join(work, "project");
  for (const [file, contents] of createRp2040ZeroStarterFiles()) {
    const destination = path.join(project, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, contents);
  }
  const cargoHome = path.join(stage, "cargo-home");
  const vendor = path.join(cargoHome, "vendor");
  run("cargo", [`+${RP2040_RUST_VERSION}`, "vendor", "--locked", vendor], project);
  writeFileSync(
    path.join(cargoHome, "config.toml"),
    `[source.crates-io]
replace-with = "vendored-sources"

[source.vendored-sources]
directory = "${RP2040_RUST_DIR}/cargo-home/vendor"
`,
  );

  // Cargo links host build scripts and proc macros before it cross-compiles firmware.
  run("docker", [
    "run",
    "--rm",
    "--platform",
    "linux/arm64",
    "-v",
    `${stage}:/out`,
    "debian:trixie-slim",
    "bash",
    "-ec",
    `
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends gcc libc6-dev >/dev/null
triplet=aarch64-linux-gnu
lib=/usr/lib/$triplet
gcc=$(gcc -print-libgcc-file-name)
mkdir -p /out/linker/{bin,gcc,runtime,usr/lib/$triplet}
cp -L /usr/bin/$triplet-gcc /out/linker/bin/gcc
cp -L /usr/bin/$triplet-ld /out/linker/bin/ld
cp -L "$(gcc -print-prog-name=collect2)" /out/linker/gcc/
cp -L "$(dirname "$gcc")/"{crt*.o,libgcc.a,libgcc_s.so} /out/linker/gcc/
cp -L "$lib/"{crt*.o,Scrt1.o,libc.so,libc_nonshared.a,libc.so.6,libm.so,libm.so.6,libmvec.so.1,libgcc_s.so.1,libpthread.a,libdl.a,librt.a,libutil.a} /out/linker/usr/lib/$triplet/
ln -s usr/lib /out/linker/lib
cp -L /lib/ld-linux-aarch64.so.1 /out/linker/usr/lib/
for dep in $(ldd /usr/bin/$triplet-ld | awk '/=> \\// { print $3 }'); do
  case "\${dep##*/}" in
    libc.so.*|libm.so.*) ;;
    *) cp -L "$dep" /out/linker/runtime/ ;;
  esac
done
chown -R ${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000} /out/linker`,
  ]);
  writeFileSync(
    path.join(stage, "bin/cc"),
    `#!/bin/sh
set -eu
linker="$(dirname "$0")/../linker"
export LD_LIBRARY_PATH="$linker/runtime\${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$linker/bin/gcc" -fno-use-linker-plugin -B"$linker/bin/" -B"$linker/gcc/" --sysroot="$linker" "$@"
`,
    { mode: 0o755 },
  );

  const output = path.resolve(`public${RP2040_RUST_ASSET}`);
  mkdirSync(path.dirname(output), { recursive: true });
  const image = path.join(path.dirname(output), `.rp2040-rust-${process.pid}.erofs`);
  try {
    run("docker", [
      "run",
      "--rm",
      "-v",
      `${stage}:/src:ro`,
      "-v",
      `${path.dirname(output)}:/out`,
      "debian:trixie-slim",
      "bash",
      "-ec",
      'apt-get update -qq && apt-get install -y -qq erofs-utils >/dev/null && mkfs.erofs -zzstd,level=9 -C131072 -L embedrust --force-uid=1000 --force-gid=1000 --preserve-mtime "$1" /src',
      "--",
      `/out/${path.basename(image)}`,
    ]);
    renameSync(image, output);
  } finally {
    rmSync(image, { force: true });
  }
  console.log(`Wrote ${output}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
