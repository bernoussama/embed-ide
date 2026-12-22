# embed-ide

Write, build and flash Arduino sketches from a browser tab. Live at https://embed-ide.bernoussama.com

![embed-ide editing the AVR blink example, with the Hardware panel open](docs/images/screenshot.png)

![Demo: open the Traffic light example, compile it (build sped up 8x), run it in the simulator and drag an LED while its wires follow](docs/images/demo.gif)

## What it is

embed-ide boots a real Linux kernel in the page using `unkernel` (Linux compiled to WebAssembly). Arduino toolchains and the USB-serial drivers `ch341`, `cp210x`, `ftdi_sio` and `pl2303` are preinstalled in that Linux. Sketches compile inside it, and the firmware is flashed to your board over Web Serial or Direct USB (WebUSB). There is no Arduino IDE and nothing to install locally.

Board presets: Arduino Uno, Arduino Nano (ATmega328P), ESP32 Dev Module, ESP32-S3 Dev Module, ESP32-C3 Dev Module. Rust on the Waveshare RP2040-Zero is also supported (see below).

### Requirements

- Editing and compiling need a browser with WebAssembly JSPI: Chrome/Edge 137+, Firefox 153+ or Safari 27+, as the app's own warning states.
- Flashing a board needs Web Serial or WebUSB, which only desktop Chromium-based browsers provide, over HTTPS or localhost.
- On Linux, the browser also needs permission to open the board. See the section below.

## Quick start (Arduino)

1. Open https://embed-ide.bernoussama.com and wait for the Linux VM to finish booting.
2. Pick a project. The editor opens with a starter sketch. To use your own, click **Open Folder**, or the **+** button (New project) and choose **Arduino sketch**.
3. In the Hardware panel on the right, choose your board from the board list.
4. Click **Verify** to compile. The first build downloads the toolchain image, so it takes a while. Output appears in the bottom panel.
5. Plug in the board and click **Web Serial** (uses the host OS serial driver) or **Direct USB** (passes the raw USB device to the Linux drivers above; use it for CH340, CP210x, FTDI and PL2303 boards).
6. Click **Build & Flash**.
7. Click **Serial Monitor** to read and send serial data. Click **Disconnect** when done.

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

Unplug and replug the board afterwards. Alternatively, add yourself to the group that owns serial ports (`uucp` on Arch, `dialout` on Debian and Ubuntu) and log in again; that covers **Web Serial** only, not **Direct USB**.

## Rust on the Waveshare RP2040-Zero

Rust support is newer than the Arduino flow. Saving UF2 files to the board drive is experimental: it has only been tested against a simulated drive, not real hardware. **Download UF2** is the fallback.

1. In the IDE, choose **New project**, select **Rust**, and create a Waveshare RP2040-Zero project. The starter blinks the onboard RGB LED on GPIO16.
2. Click **Build & Flash**. The first build can take several minutes.
3. Hold **BOOT** while plugging in the board. In the save dialog, choose the **RPI-RP2** drive and save the UF2. The board restarts after the copy. [Waveshare RP2040-Zero guide](https://www.waveshare.com/wiki/RP2040-Zero)

If the browser cannot save directly to the drive, choose **Download UF2** in the dialog and copy the file to **RPI-RP2**.

You can also open an existing Cargo project that builds one RP2040 firmware binary. The IDE builds for `thumbv6m-none-eabi`. It downloads missing crates.io packages at the versions in `Cargo.lock`, checks their checksums, and caches both downloaded crates and build artifacts across page refreshes. Cargo runs offline inside the VM. If your project uses another registry or Git dependencies, vendor those dependencies and include the source configuration in `.cargo/config.toml`.

For local development, run `pnpm build:toolchain:rust` to create the Rust image under `public/toolchains/`. The script uses rustup and Docker with Linux arm64 support. The IDE reads the image as needed during a Rust build. To publish it to the configured R2 bucket, run `pnpm deploy:images --rust-only`.

## Development

```sh
pnpm install
pnpm dev
pnpm test
pnpm run typecheck
```

## License

embed-ide is MIT licensed. The bundled unkernel kernel and busybox are GPL-2.0-only. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
