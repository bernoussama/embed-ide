// Linux desktops don't let a normal user open serial ports or raw USB devices, so Chrome can
// list a board but fails to open it until the one-time udev setup in the README is done.
export const LINUX_BOARD_ACCESS_URL =
  "https://github.com/bernoussama/embed-ide#linux-allow-the-browser-to-open-your-board";

// True on desktop Linux. Android and ChromeOS also report "Linux" and are excluded.
export function isLinuxDesktop(userAgent: string = globalThis.navigator?.userAgent ?? ""): boolean {
  return /Linux/.test(userAgent) && !/Android|CrOS/.test(userAgent);
}
