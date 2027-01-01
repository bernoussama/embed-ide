# embed-ide

Write, build and flash Arduino sketches from a browser tab. Live at https://embed-ide.bernoussama.com

![embed-ide editing the AVR blink example, with the Hardware panel open](docs/images/screenshot.png)

![Demo: open the Traffic light example, compile it (build sped up 8x), run it in the simulator and drag an LED while its wires follow](docs/images/demo.gif)

## What it is

embed-ide boots a real Linux kernel in the page using `unkernel` (Linux compiled to WebAssembly). Arduino toolchains and the USB-serial drivers `ch341`, `cp210x`, `ftdi_sio` and `pl2303` are preinstalled in that Linux. Sketches compile inside it, and the firmware is flashed to your board over Web Serial or Direct USB (WebUSB). There is no Arduino IDE and nothing to install locally.

Board presets: Arduino Uno, Arduino Nano (ATmega328P), ESP32 Dev Module, ESP32-S3 Dev Module, ESP32-C3 Dev Module. Rust on the Waveshare RP2040-Zero is also supported (see below).

### Requirements

- Editing and compiling need a browser with WebAssembly JSPI: Chrome/Edge 137+, Firefox 153+ or Safari 27+, as the app's own warning states.
- Uploading to a board needs Web Serial or WebUSB, over HTTPS or localhost. Use desktop Chrome or Edge. Firefox has Web Serial too, but uploading from it is untested. Safari has neither.
- On Linux, the browser also needs permission to open the board. See the section below.

## Quick start (Arduino)

1. Open https://embed-ide.bernoussama.com. The Linux VM boots in the background, usually in 10 to 30 seconds.
2. Pick an example such as **Traffic light**, click **Blank sketch**, or open your own project with **Open Folder** or **Open .zip**.
3. In the Hardware panel on the right, check the board and click **Change** if it isn't yours.
4. Click **Verify** to compile. Output appears in the bottom panel. The first build is the slowest: up to a minute or so for a simple Uno sketch, longer with libraries, and several minutes for ESP32.
5. No board? For the Uno examples, click **Run in Simulator** after a successful build. The simulator is alpha and runs AVR boards only.
6. With a board, plug it in and click **Connect…** (Web Serial, uses your OS's serial driver). If your OS has no driver for it, click **Without driver…** (WebUSB, uses the Linux drivers above; for CH340, CP210x, FTDI and PL2303 boards).
7. Click **Upload**.
8. Open the **Serial Monitor** tab to read and send serial data. Click **Disconnect** when done.

If the build tools fail to start, click **Retry**. The browser has to reach `embed-ide-images.bernoussama.com`, so check content blockers and firewalls.

## Linux: allow the browser to open your board

On Linux, serial ports (`/dev/ttyACM*`, `/dev/ttyUSB*`) and raw USB devices are not writable by normal users, so Chrome can list a board but fails to open it. Grant access to the logged-in user once with a udev rule:

```sh
sudo tee /etc/udev/rules.d/70-embed-ide.rules >/dev/null <<'EOF'
# Boards and USB-serial chips embed-ide connects to:
# 2341 Arduino SA, 2a03 Arduino.org, 1a86 WCH CH340/CH341/CH9102/CH343,
# 10c4 Silicon Labs CP210x, 0403 FTDI, 067b Prolific PL2303, 303a Espressif.
# TAG+="uaccess" grants the active desktop user access to serial ports and raw USB devices.
SUBSYSTEMS=="usb", ATTRS{idVendor}=="2341", TAG+="uaccess"
SUBSYSTEMS=="usb", ATTRS{idVendor}=="2a03", TAG+="uaccess"
SUBSYSTEMS=="usb", ATTRS{idVendor}=="1a86", TAG+="uaccess"
SUBSYSTEMS=="usb", ATTRS{idVendor}=="10c4", TAG+="uaccess"
SUBSYSTEMS=="usb", ATTRS{idVendor}=="0403", TAG+="uaccess"
SUBSYSTEMS=="usb", ATTRS{idVendor}=="067b", TAG+="uaccess"
SUBSYSTEMS=="usb", ATTRS{idVendor}=="303a", TAG+="uaccess"
EOF
sudo udevadm control --reload-rules && sudo udevadm trigger --subsystem-match=tty --subsystem-match=usb
```

Unplug and replug the board afterwards. Alternatively, add yourself to the group that owns serial ports (`uucp` on Arch, `dialout` on Debian and Ubuntu) and log in again; that covers **Connect…** only, not **Without driver…**.

## Rust on the Waveshare RP2040-Zero

Rust support is newer than the Arduino flow. Saving UF2 files to the board drive is experimental: it has only been tested against a simulated drive, not real hardware. **Download UF2** is the fallback.

1. In the IDE, choose **New project**, select **Rust**, and create a Waveshare RP2040-Zero project. The starter blinks the onboard RGB LED on GPIO16.
2. Click **Save UF2…**. The first build can take several minutes.
3. Hold **BOOT** while plugging in the board. In the save dialog, choose the **RPI-RP2** drive and save the UF2. The board restarts after the copy. [Waveshare RP2040-Zero guide](https://www.waveshare.com/wiki/RP2040-Zero)

If the browser cannot save directly to the drive, choose **Download UF2** in the dialog and copy the file to **RPI-RP2**.

You can also open an existing Cargo project that builds one RP2040 firmware binary. The IDE builds for `thumbv6m-none-eabi`. It downloads missing crates.io packages at the versions in `Cargo.lock`, checks their checksums, and caches both downloaded crates and build artifacts across page refreshes. Cargo runs offline inside the VM. If your project uses another registry or Git dependencies, vendor those dependencies and include the source configuration in `.cargo/config.toml`.

For local development, run `pnpm build:toolchain:rust` to create the Rust image under `public/toolchains/`. The script uses rustup and Docker with Linux arm64 support. The IDE reads the image as needed during a Rust build. To publish it to the configured R2 bucket, run `pnpm deploy:images --rust-only`.

## Development

You need Node 24.20 or newer and pnpm 10 or newer (pnpm 9 stops with "packages field missing or empty").

```sh
pnpm install
pnpm dev             # http://localhost:5173
pnpm test
pnpm run typecheck
```

`pnpm dev` reads the Linux and toolchain images from the public bucket, so you don't need to build them. An image you build into `public/` is used instead. Set `VITE_IMAGES_BASE_URL` to use another host.

First builds are faster with the optional build cache image, which holds compiled ESP32 cores, precompiled `Arduino.h` headers and the Rust starter's compiled crates. With the other images in `public/`, `pnpm build:toolchain:cache` makes it and `pnpm deploy:images --cache-only` publishes it. It must match the toolchain images, so when you change one of those, build it again under a new name (`BUILD_CACHE_ASSET` in `src/toolchain/build-cache.ts`).

`pnpm test:e2e` boots the VM in Chromium, then compiles and simulates an example. Run `pnpm exec playwright install chromium` once first. CI also runs it in WebKit and phone emulation, and builds the ESP32 and Rust starters; `pnpm exec playwright test -c e2e` runs everything, takes much longer and also needs `pnpm exec playwright install webkit`.

## License

The embed-ide source code is [MIT licensed](LICENSE). Bundled third-party components keep their own licenses; the unkernel kernel and busybox, for example, are GPL-2.0-only. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
