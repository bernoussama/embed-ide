# embed-ide

Working repository for a browser-based, cross-platform embedded IDE powered by `unkernel` (Linux in WebAssembly with Web Serial / WebUSB passthrough).

## Linux: allow the browser to open your board

On Linux, serial ports (`/dev/ttyACM*`, `/dev/ttyUSB*`) and raw USB devices are not writable by normal users, so Chrome can list a board but fails to open it. Grant access to the logged-in user once with a udev rule:

```sh
sudo tee /etc/udev/rules.d/70-embed-ide.rules >/dev/null <<'EOF'
# Boards and USB-serial chips embed-ide connects to. uaccess grants the active desktop user access.
SUBSYSTEMS=="usb", ATTRS{idVendor}=="2341", TAG+="uaccess"  # Arduino SA
SUBSYSTEMS=="usb", ATTRS{idVendor}=="2a03", TAG+="uaccess"  # Arduino.org
SUBSYSTEMS=="usb", ATTRS{idVendor}=="1a86", TAG+="uaccess"  # WCH CH340 / CH341 / CH9102 / CH343
SUBSYSTEMS=="usb", ATTRS{idVendor}=="10c4", TAG+="uaccess"  # Silicon Labs CP210x
SUBSYSTEMS=="usb", ATTRS{idVendor}=="0403", TAG+="uaccess"  # FTDI
SUBSYSTEMS=="usb", ATTRS{idVendor}=="067b", TAG+="uaccess"  # Prolific PL2303
SUBSYSTEMS=="usb", ATTRS{idVendor}=="303a", TAG+="uaccess"  # Espressif
EOF
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Unplug and replug the board afterwards. Alternatively, add yourself to the group that owns serial ports (`uucp` on Arch, `dialout` on Debian and Ubuntu) and log in again; that covers **Web Serial** only, not **Direct USB**.

## Test Rust on the Waveshare RP2040-Zero

1. In the IDE, choose **New project**, select **Rust**, and create a Waveshare RP2040-Zero project. The starter blinks the onboard RGB LED on GPIO16.
2. Click **Build & Flash**. The first build can take several minutes.
3. Hold **BOOT** while plugging in the board. In the save dialog, choose the **RPI-RP2** drive and save the UF2. The board restarts after the copy. [Waveshare RP2040-Zero guide](https://www.waveshare.com/wiki/RP2040-Zero)

If the browser cannot save directly to the drive, choose **Download UF2** in the dialog and copy the file to **RPI-RP2**.

You can also open an existing Cargo project that builds one RP2040 firmware binary. The IDE builds for `thumbv6m-none-eabi`. It downloads missing crates.io packages at the versions in `Cargo.lock`, checks their checksums, and caches both downloaded crates and build artifacts across page refreshes. Cargo runs offline inside the VM. If your project uses another registry or Git dependencies, vendor those dependencies and include the source configuration in `.cargo/config.toml`.

For local development, run `pnpm build:toolchain:rust` to create the Rust image under `public/toolchains/`. The script uses rustup and Docker with Linux arm64 support. The IDE reads the image as needed during a Rust build. To publish it to the configured R2 bucket, run `pnpm deploy:images --rust-only`.
