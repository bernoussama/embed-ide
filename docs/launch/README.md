# Launch kit

Posts, dates and checks for the first public launch of embed-ide.

- Production: https://embed-ide.bernoussama.com
- Source: https://github.com/bernoussama/embed-ide

Nothing here has been posted yet.

**HN rule:** the [HN guidelines](https://news.ycombinator.com/newsguidelines.html) say "Don't post generated text or AI-edited text", and [Show HN](https://news.ycombinator.com/showhn.html) asks makers to explain their own involvement. The Show HN text and replies below were drafted with an AI agent. Use them as a fact sheet and write the HN first comment and replies in your own words. The Reddit draft is fine to adapt, but check each subreddit's rules on AI-written posts too.

## Dates

| When                           | Where     | Time                                         |
| ------------------------------ | --------- | -------------------------------------------- |
| Sat Dec 26 or Sun Dec 27, 2026 | r/arduino | 14:00–16:00 Morocco time (8–10am US Eastern) |
| Tue Jan 5 or Wed Jan 6, 2027   | Show HN   | 15:00–16:00 Morocco time (9–10am US Eastern) |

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
>
> - Write a sketch, hit Verify, and it compiles with the real arduino-cli. A small Linux VM runs inside the page and does the build.
> - Upload to a real board over USB with Web Serial, straight from the browser.
> - Run your sketch in a built-in simulator (LEDs, buttons, buzzer, NeoPixels, LCD, OLED, servo…) before wiring anything.
> - Libraries install from the official Arduino library index.
> - Open a folder or a .zip, start from one of the examples, or share a sketch as a link.
>
> Boards: Arduino Uno R3 and classic Nano (ATmega328P). ESP32 compiles too, but it's slow for now (several minutes per build), so treat it as experimental.
>
> Limits:
>
> - Editing and compiling work in recent Chrome, Edge, Firefox and Safari. For uploading to a board I recommend desktop Chrome or Edge.
> - The first build takes a while: simple Uno sketches took 15–25 s for me, examples with libraries can take over a minute. Later builds are faster.
> - The simulator is alpha: AVR boards only, and some parts are missing.
>
> If you just got a starter kit, you can try your first sketches here before touching a breadboard. Feedback and bug reports are very welcome.
>
> Source: https://github.com/bernoussama/embed-ide

## Show HN (fact sheet: rewrite in your own words)

**Title:** Show HN: An Arduino IDE that runs Linux in your browser to compile sketches

**URL:** https://embed-ide.bernoussama.com

**First comment, points to cover:**

> Hi HN, I built embed-ide, a browser-based IDE for Arduino boards (Uno R3 and classic Nano; ESP32 is experimental).
>
> Instead of porting the toolchain to WASM or compiling on a server, it runs a small Linux VM in the page using unkernel (Linux compiled to WebAssembly, using JSPI). Inside the VM it runs the unmodified arduino-cli and gcc toolchains. Your code is compiled on your machine; there's no build server to pay for or scale.
>
> Other parts:
>
> - Monaco editor.
> - A simulator built on avr8js and Wokwi's elements, with an A* router for auto-routed wires.
> - Arduino libraries come from the official index. The browser downloads the archives directly from downloads.arduino.cc (it serves CORS headers), checks their SHA-256 and unpacks them into the VM.
> - Upload to real boards over Web Serial.
> - The Debian filesystem and toolchain images are on Cloudflare R2 and read in chunks as needed.
>
> Known limits:
>
> - Editing and compiling need WebAssembly JSPI (Chrome/Edge 137+, Firefox 153+, Safari 27+). Without it you can still run the precompiled simulator examples. For uploading I recommend desktop Chrome or Edge.
> - The first build is slow: 15–25 s for a simple Uno sketch, over a minute with libraries. Rebuilds are faster, and I'm working on it.
> - ESP32 compiles but takes minutes per build in the VM, so it's experimental.
>
> Source: https://github.com/bernoussama/embed-ide

## Measured on production (Dec 18, desktop Chromium, same tab)

| Build                                       | Time   |
| ------------------------------------------- | ------ |
| Blink on ESP32, first build (cold VM)       | 494 s  |
| Blink on ESP32, rebuild, no changes         | 280 s  |
| Traffic light (Uno), first build in that VM | 23.7 s |

Earlier runs on archbtw: Traffic light 20.7 s, NeoPixel rainbow 15.7 s, Buzzer melody 14.3 s, I2C OLED 64.9 s (first builds).

The Uno run came after the ESP32 builds in the same VM, so it isn't a cold-start number. The "Built in" time shown in the IDE excludes installing an example's libraries beforehand.

## PR #54 (faster builds) and these posts

PR #54 is open and not merged. If it gets merged before launch:

- First builds with libraries got slower in its own measurements (I2C OLED 57.8 s → 93.1 s, NeoPixel 12.9 s → 15.4 s). That makes "over a minute with libraries" closer to a minute and a half.
- Warm rebuilds get faster (OLED 28.7 s → 14.4 s), so "later builds are faster" still holds.
- Its four Uno benchmarks used 7–18% more flash without LTO. Nano sizes weren't measured. It retries with LTO on overflow, but that path is untested in the browser.
- It also changes ESP32 startup (`board details` 13.2 s → 6.0 s), but full ESP32 build times with it are unknown.

Recommendation: keep #54 unmerged until after launch, or re-measure the checklist times with it merged and fix the numbers in the posts.

## Ready replies

Facts to answer common questions. On HN, write replies yourself.

**Why not compile gcc to WASM / use a build server?**

> Porting avr-gcc, the ESP32 toolchain and arduino-cli to WASM is a lot of separate ports that each break on upgrades. Running real Linux means the stock toolchains and arduino-cli run unmodified, and new boards are a toolchain image instead of a port. A build server would be faster on the first build, but it costs money per user and means your code leaves your machine.

**Is my code private? Does it go to a server?**

> Your sketch compiles in the VM in your tab; it isn't sent to a build server. The site uses Umami and Cloudflare analytics. Umami gets page info (path, referrer, screen size, language) and events like build results, timings, board type and simulator example names, but no source code. The IDE also fetches the GitHub star count, the toolchain images and any libraries you install.

**Are share links private?**

> The project goes in the URL fragment (`#share=…`), which browsers don't send to the server. But it's only compressed, not encrypted: anyone with the link can read the files in it. Remove Wi-Fi passwords and API keys before sharing. The same goes for the bug-report button: it puts up to 40 lines of build log into a GitHub issue, so check it before submitting.

**Does it work in Firefox / Safari?**

> Editing and compiling need WebAssembly JSPI: Chrome/Edge 137+, Firefox 153+, Safari 27+. Without JSPI you can still click "Try the simulator examples anyway" and run the precompiled examples. Uploading needs Web Serial or WebUSB: desktop Chrome and Edge have it, Firefox has Web Serial since 151 but I haven't tested uploads there, Safari has neither.

**ESP32?**

> It compiles with the real ESP32 Arduino core (pick "Blink on ESP32" on the start screen), but it's slow: on production, Blink took about 8 minutes the first time and about 5 minutes to rebuild. That's why the post calls it experimental. Speeding it up is on my list. The simulator is AVR only for now.

**Uno R4 / Nano Every / other boards?**

> Not yet. The board presets are the Uno R3, the classic ATmega328P Nano, and (experimental) ESP32 Dev Module, S3 and C3. The toolchain image (`arduino-avr-esp32`) has only the classic AVR and ESP32 cores, so the R4 and Nano Every cores aren't there. Other classic AVR boards (Mega, Leonardo) might work by setting the board in a `sketch.yaml`, but that's untested.

**Why is the first build slow?**

> On desktop, Linux starts booting when you open the IDE. The Debian filesystem and toolchains are read from Cloudflare R2 in chunks as needed, and the first build also prepares the board core and any libraries. Later builds reuse that. Speeding up first builds is the main thing I'm working on.

**Does it save my work? Does it work offline?**

> If you open a local folder, edits save straight to disk (where the browser supports it). Imported projects are stored in the browser. Edits to the built-in examples are lost on reload, so download them first. You need a connection to open the IDE and fetch tools and libraries that aren't cached yet.

**Linux: "Connect" sees the board but can't open it.**

> Linux doesn't let normal users open serial ports by default. The README has a one-time udev rule: https://github.com/bernoussama/embed-ide#linux-allow-the-browser-to-open-your-board

**Is it open source? License?**

> The IDE source is MIT. The Linux kernel, BusyBox and toolchains keep their upstream licenses; see THIRD-PARTY-NOTICES.md in https://github.com/bernoussama/embed-ide

## Checks before posting

Run these in a fresh incognito window on desktop Chrome, the morning of each post. Note the time from opening the page to "VM ready" separately from Verify-to-done.

- [ ] https://embed-ide.bernoussama.com loads, the start screen shows, Pin's offer appears and "No thanks" closes it.
- [ ] **Traffic light** → Verify succeeds. Note the time.
- [ ] Verify again: rebuild is faster.
- [ ] **I2C OLED** → Verify succeeds (first library build). Note the time, including the library install, and match the posts' "over a minute with libraries".
- [ ] **Blink on ESP32** in a fresh session → Verify succeeds, then Verify again unchanged. Note both times (Dec 18: 494 s and 280 s). If they're much faster, update the ESP32 wording in both posts.
- [ ] A sketch with a deliberate error shows a readable error. The bug-report dialog opens and its text is editable.
- [ ] Simulator: Traffic light runs, dragging a part keeps wires attached.
- [ ] Upload Blink to a real Uno over Web Serial.
- [ ] Share link: click Share, open the link in another incognito window, the project loads.
- [ ] Firefox and Safari desktop: open the site, Verify Traffic light succeeds.
- [ ] A browser without JSPI: the notice shows and "Try the simulator examples anyway" works.
- [ ] Android Chrome and iOS Safari: open Traffic light, try Verify and Run in the simulator.
- [ ] Cost: in DevTools, note bytes transferred for a fresh page load, an Uno Verify and an ESP32 Verify. Check R2 read operations in the Cloudflare dashboard and set a billing alert. Egress is free, but R2 charges for reads past the free allowance ([pricing](https://developers.cloudflare.com/r2/pricing/)).
- [ ] The GitHub README matches the posts (browser list, boards) and links back to the site.
- [ ] PR #54 (faster builds) is either still unmerged, or the build times above were measured with it merged.
- [ ] Umami is receiving events. During launch, compare `app_opened` with `vm_ready` and `verify_failed` to catch boot or build failures (there's no separate error reporting).
