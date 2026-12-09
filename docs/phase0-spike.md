# Phase 0 Technical Spike Results

This document records the empirical benchmarks, architectural discoveries, and local verification steps from the Phase 0 `unkernel` spike for `embed-ide`.

## 1. Environment & Versions

- **Runtime**: `unkernel@0.3.0-261130-3ef745b` (Linux `7.3.4+` `aarch64` SMP in WebAssembly + `kwemu` JIT)
- **Base Distro**: Stock `debian.erofs` (Debian 13 `trixie` `arm64`, `74.2 MiB` / `77,791,232` bytes)
- **Toolchain (`arduino-cli`)**: `1.6.0` (`Linux_ARM64`)
  - `arduino:avr@1.8.8` (`avr-gcc 7.3.0`, `avrdude`)
  - `esp32:esp32@4.0.0` (`xtensa-esp-elf-gcc` / `xtensa-esp32s3-elf-gcc 15.2.0`, `esptool v5.3.1`)

## 2. Image Footprint & EROFS Findings

| Artifact                                                         | Size                                    | Notes                                                                                                                                                                                                                         |
| ---------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stock `public/distros/debian.erofs`                              | **74.2 MiB**                            | Read-only base rootfs streamed via HTTP Range requests                                                                                                                                                                        |
| Unpruned `/opt/toolchains` (`arduino:avr` + `esp32:esp32@4.0.0`) | **7.5 GiB**                             | Included all 10 SoC lib packs, `gdb`, `openocd`, `library_index.json`                                                                                                                                                         |
| Pruned `tmp/toolchain-stage` (unpacked)                          | **5,563.2 MiB**                         | Removed staging/tmp/`library_index.json*`, pruned `gdb`/`openocd`/`dfu-util` & unused SoC libs (`s2`, `c5`, `c6`, `h2`, `p4`, `p4_es`, `s31`) to stub dirs; added bundled `python3.13` + `pyserial` + pre-warmed `core-cache` |
| Packed `public/toolchains/arduino-avr-esp32.erofs`               | **1,405.3 MiB** (`1,473,613,824` bytes) | Packed with `mkfs.erofs -zzstd,level=9 -C131072 -L embedtc`                                                                                                                                                                   |

### Critical Discoveries During Packing

1. **`zstd` EROFS compression is required (not `lz4`/`lz4hc`)**: An initial `lz4hc` EROFS image (`2,370.7 MiB`) triggered `Bus error` / `Segmentation fault` when executing ELF binaries inside `unkernel`. Per `unkernel`'s own `guest/lib/image.sh`, `lz4`/`lz4hc` EROFS reads hit `ENOMEM` on `unkernel`'s flat `vmalloc`, whereas `zstd` (`-zzstd,level=9 -C131072`) works reliably under both UP and SMP kernels.
2. **Self-contained `python3` + `pyserial` inside `/opt/toolchains`**: Stock `debian.erofs` does not ship `python3` or `ccache`, yet `esp32:esp32` invokes `python3` during compilation (`gen_esp32part.py`) and upload (`flasher.py`). Bundling `/opt/toolchains/python` (`python3.13`, stdlib, `pyserial`, and required `.so` libraries like `libexpat.so.1`) behind `/opt/toolchains/bin/python3` keeps compilation and flashing 100% self-contained on unmodified stock `debian.erofs`.
3. **10 MiB+ download space in guest `/tmp`**: `tmpfs` `/tmp` in a `2048 MiB` guest defaults to `1024 MiB`, which `esp-x32` (314 MiB) + `esp-rv32` (777 MiB) exceed during installation. Staging downloads on `/data` (`/var/tmp/arduino-dl`) with a `12 GiB` sparse `ext4` image solved installation cleanly.

## 3. Compilation & Hardware Verification Benchmarks

All timings measured with `2048 MiB` guest memory, `worker: true, cpus: 4, transport: shared`:

| Measurement                                               | Duration                  | Notes / Output                                                                                |
| --------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------- |
| `unkernel` boot time (Node SMP `cpus=4`)                  | **1.8s – 2.3s**           | `2239 ms` / `2275 ms` / `1832 ms`                                                             |
| `arduino:avr:uno` cold compile                            | **39.6s** (`39,589 ms`)   | `5,532 B` `.hex`                                                                              |
| `arduino:avr:uno` incremental compile                     | **16.3s** (`16,291 ms`)   | After `.ino` edit in mounted `MemoryFs`                                                       |
| `arduino:avr:uno` **100% offline** `.erofs` compile       | **20.3s** (`20,288 ms`)   | Unmodified `debian.erofs` + read-only `embedtc` EROFS, seeded `core.a`, `5,418 B` `.hex`      |
| `esp32:esp32:esp32` cold compile                          | **>12 minutes**           | Aborted at `12m06s` after `core.a` and `.elf` completed; drove pre-warmed `core-cache` design |
| `esp32:esp32:esp32` incremental (`core.a` cached, `-j 4`) | **194.3s** (`194,302 ms`) | `291,360 B` `.bin`, `4,194,304 B` `.merged.bin`                                               |
| `esp32:esp32:esp32` **100% offline** `.erofs` compile     | **186.2s** (`186,162 ms`) | Fresh `/workspace/custom-esp32` path, `reused core.a=true`, `291,184 B` `.bin`                |
| `FakeSerialBackend` (`/dev/ttyACM0`, `115200` baud)       | **PASS**                  | Verified `open(115200)`, 5 `setSignals` (DTR/RTS) transitions, `EMBED_IDE_OK\n` loopback      |

### ESP32 Incremental Phase Breakdown (`194.3s` total)

From timestamped `arduino-cli compile -v -j 4`:

- `0.0s → 10.4s` (**10.4s**): `arduino-cli` startup and platform discovery
- `11.5s → 19.1s` (**7.6s**): Bootloader `esptool elf2image`
- `19.7s → 31.6s` (**11.9s**): `xtensa-esp32-elf-g++ -E` (library detection across IDF headers)
- `31.6s → 45.9s` (**14.3s**): `xtensa-esp32-elf-g++ -E` + `ctags` (prototype generation)
- `46.0s → 91.4s` (**45.4s**): `xtensa-esp32-elf-g++ -c` compiling sketch against ESP-IDF + Arduino headers
- `91.4s → 94.0s` (**2.6s**): Reusing pre-compiled `core/*.o` and `core/core.a` (eliminates >10 min cold core compile)
- `94.1s → 174.2s` (**80.1s**): Single-threaded GNU `ld` linking against `183 MiB` of `esp32-libs`
- `174.2s → 192.9s` (**18.7s**): `esptool elf2image`, `python3 gen_esp32part.py`, `esptool merge-bin`, `size`

## 4. Future Optimization Levers (Post-Phase 0)

1. **Pre-warm `core-cache` for `arduino:avr:nano`, `esp32:esp32:esp32s3`, and `esp32:esp32:esp32c3`**: Currently `core-cache` ships pre-warmed `core.a` for `arduino:avr:uno` and `esp32:esp32:esp32`; pre-warming S3/C3/Nano gives all preset boards immediate incremental compile speed on first browser build.
2. **Split per-family EROFS images**: Splitting AVR (`<100 MiB`), ESP32 Xtensa (`esp-x32`), and ESP32 RISC-V (`esp-rv32`, `2.7 GiB` unpacked) into separate `.erofs` packs will cut `arduino-avr-esp32.erofs` drastically for users who only target one architecture.
3. **Skip redundant bootloader / `merge-bin` during plain "Build"**: Caching `bootloader.bin` per project and deferring `merge-bin` unless exporting/flashing can shave ~15s off ESP32 build loops.
4. **Evaluate `esp32:esp32@2.0.17` vs `4.0.0` or precompiled header (`.gch`) experiments**: Shrinking IDF link archive size and C++ header parse overhead directly targets the 80s link + 72s parse bottleneck.

## 5. Testing Physical Arduino & ESP32 Boards in Chromium

> Requires a **desktop Chromium browser** (Chrome/Edge 137+, Brave, Opera) over `http://localhost` or `https://` for Web Serial, File System Access API (`showDirectoryPicker`), WebAssembly JSPI, and `COOP`/`COEP` worker SMP.

1. Ensure the runtime images are built locally (already present if you just ran the spike, otherwise run once):
   ```bash
   pnpm spike:compile
   pnpm build:toolchain
   ```
   This populates `public/distros/debian.erofs` and `public/toolchains/arduino-avr-esp32.erofs` (both gitignored).
2. Start the Vite dev server (configured with `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, and HTTP Range serving for `.erofs` images):
   ```bash
   pnpm dev
   ```
3. Open the printed `http://localhost:5173` URL in desktop Chromium:
   - Wait for the status pill in the top-right to turn green (`Linux 4x · 2048M`).
   - Use the built-in **Starter Sketches** (`/blink-avr/blink-avr.ino` or `/blink-esp32/blink-esp32.ino`), or click **Open Folder** to mount a local firmware directory from disk.
   - Select your board in the toolbar dropdown (`Arduino Uno` or `ESP32 Dev Module`).
   - Plug in your Arduino or ESP32 over USB, click **Connect Board**, and grant the Web Serial port in Chromium's chooser.
   - Click **Build & Flash** to compile inside `unkernel` and flash over `/dev/ttyACM0`, then switch to the **Serial Monitor** tab (`115200` baud) to inspect live board output.
