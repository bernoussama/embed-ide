# Third-party notices

embed-ide's own source is MIT ([LICENSE](LICENSE)). The deployed app bundles or loads the components below, which keep their own licenses.

## unkernel (npm `unkernel`, bundled in the build)

Source: <https://github.com/pithings/unkernel>. Upstream notices ship with the app at `/licenses/unkernel/` (`LICENSE`, `LICENSE-MIT`, `THIRD-PARTY.md`), copied from `node_modules/unkernel` at build time.

- JavaScript SDK (`web.mjs`): MIT.
- `unkernel.wasm` (kernel bundle): GPL-2.0.
  - Linux 7.3 with unkernel's `arch/wasm` patches: GPL-2.0-only. Source: kernel.org stable tag plus `kernel/patches/linux` in the unkernel repository.
  - BusyBox 1.37.0 (Alpine `busybox-static`): GPL-2.0-only. Source: <https://busybox.net> and Alpine aports (<https://gitlab.alpinelinux.org/alpine/aports/-/tree/master/main/busybox>).
- `virgl.mjs`, `virgl.wasm`, `kwvk-naga.wasm` (GPU helpers, shipped only if the app loads them): GPL-2.0-or-later, embedding virglrenderer (MIT), Emscripten (MIT), musl (MIT), compiler-rt (Apache-2.0 WITH LLVM-exception), naga and Rust crates (MIT / Apache-2.0 and others). Details in unkernel's `THIRD-PARTY.md`.

Corresponding source for the GPL components is available from the unkernel repository above and the upstream projects named there.

## Toolchain images (hosted on R2, not in the build output)

Built by `scripts/build-toolchain-image.ts` and `scripts/build-rp2040-rust-toolchain.ts`, mounted into the guest as read-only `.erofs` images. Each package inside keeps its upstream license.

- `distros/debian.erofs`: Debian packages (licenses in `/usr/share/doc/*/copyright` inside the image).
- `toolchains/arduino-avr-esp32.erofs`: arduino-cli, Arduino AVR core and avr-gcc, ESP32 Arduino core and Espressif Xtensa/RISC-V toolchains, Python runtime. Licenses are those of the respective upstream packages (largely GPL/LGPL for the compilers and binutils, Apache-2.0 / LGPL for the cores).
- RP2040 Rust image: Rust toolchain (MIT OR Apache-2.0), elf2uf2-rs, flip-link (MIT OR Apache-2.0 or similar; check upstream).

A per-package license inventory for these images has not been compiled. Source for GPL packages is available from the upstream projects and Debian (<https://sources.debian.org>).

## npm dependencies

React, TanStack Router, Monaco Editor and others are bundled into `/assets`. Their licenses are in each package's `LICENSE` in `node_modules` (React, TanStack Router, Monaco: MIT). The firmware simulator uses avr8js and @wokwi/elements (both MIT, Wokwi) and React Flow (`@xyflow/react`, MIT).
