# Launch kit

Posts, dates and checks for the first public launch of embed-ide.

- Production: https://embed-ide.bernoussama.com
- Source: https://github.com/bernoussama/embed-ide

Nothing here has been posted yet.

## Dates

| When | Where | Time |
|---|---|---|
| Sat Dec 26 or Sun Dec 27, 2026 | r/arduino | 14:00–16:00 Morocco time (8–10am US Eastern) |
| Tue Jan 5 or Wed Jan 6, 2027 | Show HN | 15:00–16:00 Morocco time (9–10am US Eastern) |

- r/arduino first: people unpack Christmas starter kits that weekend, and hobby subreddits are busiest on weekends.
- HN after the holidays. The week in between is for fixing what Reddit finds.
- Stay online for 3–4 hours after each post and answer comments.
- Read each subreddit's sidebar rules on the day. They weren't checked when this was written.

## The GIF / video to record

30–60 s, desktop Chrome, 1280×800 or larger, no audio needed (Pin's voice is on by default: click Mute).

1. Start screen → click **Traffic light** (or **Simulator demo**).
2. Click **Verify** and let the build finish. Cut the wait if it's long, but don't fake the result.
3. Open the **Simulator** tab and press run: LEDs cycle.
4. Drag a part: the wires follow and route around the board.
5. Optional second clip: **Upload** to a real Uno over Web Serial, with the board blinking on camera.

Use the GIF at the top of the Reddit post. Use the video for X / Bluesky / Mastodon.

## r/arduino post

**Title:** I made a free Arduino IDE that runs entirely in the browser, with a simulator, no install

**Body:**

> I got tired of setting up toolchains on every machine, so I built an Arduino IDE that runs in a browser tab: https://embed-ide.bernoussama.com
>
> [GIF]
>
> What it does:
> - Write a sketch, hit Verify, and it compiles with the real arduino-cli. A small Linux VM boots inside the page and runs it.
> - Upload to a real board over USB with Web Serial, straight from the browser.
> - Run your sketch in a built-in simulator (LEDs, buttons, buzzer, NeoPixels, LCD, OLED, servo…) before wiring anything.
> - Libraries install from the official Arduino library index.
> - Open a folder or a .zip, start from one of the examples, or share a sketch as a link.
>
> Boards: Arduino Uno and Nano. ESP32 compiles too, but it's slow for now (several minutes per build), so treat it as experimental.
>
> Limits:
> - Works in recent Chrome, Edge, Firefox and Safari. Uploading to a real board needs desktop Chrome or Edge.
> - The first build takes a while (around 10–60 s, depending on libraries) while the VM warms up. Later builds are faster.
> - The simulator is alpha: AVR boards only, and some parts are missing.
>
> If you just got a starter kit, you can try your first sketches here before touching a breadboard. Feedback and bug reports are very welcome.
>
> Source: https://github.com/bernoussama/embed-ide

## Show HN

**Title:** Show HN: An Arduino IDE that runs Linux in your browser to compile sketches

**URL:** https://embed-ide.bernoussama.com

**First comment:**

> Hi HN, I built embed-ide, a browser-based IDE for Arduino boards (Uno and Nano; ESP32 is experimental).
>
> Instead of porting the toolchain to WASM or compiling on a server, it boots a small Linux VM in the page using unkernel (Linux compiled to WebAssembly, using JSPI). Inside the VM it runs the unmodified arduino-cli and gcc toolchains. Your code is compiled on your machine; there's no build server to pay for or scale.
>
> Other parts:
> - Monaco editor.
> - A simulator built on avr8js and Wokwi's elements, with an A* router for auto-routed wires.
> - Libraries come straight from downloads.arduino.cc (which serves CORS headers), checked by SHA-256 and unpacked into the VM.
> - Upload to real boards over Web Serial.
> - The VM and toolchain images are served from Cloudflare R2 and fetched in chunks as needed.
>
> Known limits:
> - Editing, compiling and the simulator work in recent Chrome, Edge, Firefox and Safari (they need WebAssembly JSPI). Uploading to a board needs desktop Chrome or Edge, for Web Serial.
> - The first AVR build is slow (10–60 s) while the VM warms up. Rebuilds are faster, and I'm working on it.
> - ESP32 compiles but takes minutes per build in the VM, so it's experimental.
>
> Happy to go into how any of it works. Source is here: https://github.com/bernoussama/embed-ide

## Measured on production (Dec 18, desktop Chromium, same tab)

| Build | Time |
|---|---|
| Blink on ESP32, first build (cold VM) | 494 s |
| Blink on ESP32, rebuild, no changes | 280 s |
| Traffic light (Uno), first build in that VM | 23.7 s |

Earlier runs on archbtw: Traffic light 20.7 s, NeoPixel rainbow 15.7 s, Buzzer melody 14.3 s, I2C OLED 64.9 s (first builds).

## PR #54 (faster builds) and these posts

PR #54 is open and not merged. If it gets merged before launch:
- First builds with libraries got slower in its own measurements (I2C OLED 57.8 s → 93.1 s, NeoPixel 12.9 s → 15.4 s). That breaks "10–60 s" in both posts.
- Warm rebuilds get faster (OLED 28.7 s → 14.4 s), so "later builds are faster" still holds.
- Uno/Nano sketches get 7–18% bigger without LTO; it retries with LTO on overflow, but that path is untested in the browser.
- It doesn't touch ESP32 compile speed (only `board details` got faster, 13.2 s → 6.0 s).

Recommendation: keep #54 unmerged until after launch, or re-measure the checklist times with it merged and fix the numbers in the posts.

## Ready replies

**Why not compile gcc to WASM / use a build server?**
> Porting avr-gcc, the ESP32 toolchain and arduino-cli to WASM is a lot of separate ports that each break on upgrades. Running real Linux means the stock toolchains and arduino-cli run unmodified, and new boards are a toolchain image instead of a port. A build server would be faster on the first build, but it costs money per user and means your code leaves your machine.

**Is my code private? Does it go to a server?**
> Compiling happens in the VM in your tab; your sketch isn't uploaded anywhere. Share links put the project in the URL fragment (`#share=…`), which browsers don't send to the server. The site does load anonymous usage analytics (Umami: page views and events like "verify succeeded, board, seconds"; no code or file names) and Cloudflare's page analytics.

**Does it work in Firefox / Safari?**
> Editing, compiling and the simulator need WebAssembly JSPI: Chrome/Edge 137+, Firefox 153+, Safari 27+. Uploading to a board needs Web Serial or WebUSB, which only desktop Chrome and Edge have. On older browsers you get the simulator examples.

**ESP32?**
> It compiles with the real ESP32 Arduino core (pick "Blink on ESP32" on the start screen), but it's slow: on production, Blink took about 8 minutes the first time and about 5 minutes to rebuild. That's why the post calls it experimental. Speeding it up is on my list. The simulator is AVR only for now.

**Why is the first build slow?**
> The first Verify boots the VM, pulls the toolchain image in chunks and sets up the core. Later builds reuse that. Speeding up first builds is the main thing I'm working on.

**Linux: "Connect" sees the board but can't open it.**
> Linux doesn't let normal users open serial ports by default. The README has a one-time udev rule: https://github.com/bernoussama/embed-ide#linux-allow-the-browser-to-open-your-board

**Is it open source? License?**
> Yes, MIT: https://github.com/bernoussama/embed-ide

## Checks on production right before posting

Run these in a fresh incognito window on desktop Chrome, the morning of each post.

- [ ] https://embed-ide.bernoussama.com loads, the start screen shows, Pin's offer appears and "No thanks" closes it.
- [ ] **Traffic light** → Verify succeeds. Note the first-build time.
- [ ] Verify again: rebuild is faster.
- [ ] **I2C OLED** → Verify succeeds (first library build). Note the time; if it's over 60 s, change "10–60 s" in the posts.
- [ ] **Blink on ESP32** → Verify succeeds. Note the time (Dec 18: 494 s first build, 280 s rebuild). If it's much faster by then, update the ESP32 wording in both posts.
- [ ] Simulator: Traffic light runs, dragging a part keeps wires attached.
- [ ] Upload Blink to a real Uno over Web Serial.
- [ ] Share link: click Share, open the link in another incognito window, the project loads.
- [ ] Firefox: open the site, Verify Traffic light succeeds.
- [ ] Mobile: site opens without breaking (simulator / notice).
- [ ] The GitHub README matches the posts (browser list, boards) and links back to the site.
- [ ] PR #54 (faster builds) is either still unmerged, or the build times above were measured with it merged.
- [ ] Umami dashboard is receiving events, so you can see what launch traffic does.
