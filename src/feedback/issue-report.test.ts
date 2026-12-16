import { describe, expect, it } from "vite-plus/test";
import {
  ISSUE_BASE_URL,
  MAX_BUILD_OUTPUT_LINES,
  MAX_ISSUE_URL_LENGTH,
  buildIssueDraft,
  buildIssueUrl,
  lastLines,
} from "./issue-report.ts";

const baseInput = {
  appVersion: "0.1.0",
  commit: "abc1234",
  userAgent: "Mozilla/5.0 Test Browser",
  jspi: true,
  webSerial: true,
  webUsb: false,
  board: "arduino:avr:uno",
  buildLog: "",
};

describe("issue report", () => {
  it("keeps only the last N lines of build output", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`);
    const result = lastLines(`${lines.join("\n")}\n`, MAX_BUILD_OUTPUT_LINES);
    expect(result.split("\n")).toHaveLength(40);
    expect(result.startsWith("line 11\n")).toBe(true);
    expect(result.endsWith("line 50")).toBe(true);
  });

  it("builds a GitHub issue URL with an encoded title and body", () => {
    const url = buildIssueUrl("Crash & burn #1", "A = B & C 100%\nnext line");
    expect(url.startsWith(`${ISSUE_BASE_URL}?title=`)).toBe(true);
    const parsed = new URL(url);
    expect(parsed.searchParams.get("title")).toBe("Crash & burn #1");
    expect(parsed.searchParams.get("body")).toBe("A = B & C 100%\nnext line");
    expect(url).not.toContain("Crash &");
    expect(url).not.toContain("\n");
  });

  it("prefills environment details and truncates long build logs to fit GitHub's URL limit", () => {
    const log = Array.from({ length: 60 }, (_, i) => `log line ${i + 1} ${"x".repeat(400)}`).join(
      "\n",
    );
    const draft = buildIssueDraft({ ...baseInput, buildLog: log });
    const url = buildIssueUrl(draft.title, draft.body);

    expect(draft.body).toContain("- App: v0.1.0 (abc1234)");
    expect(draft.body).toContain("- Board: arduino:avr:uno");
    expect(draft.body).toContain("- Browser: Mozilla/5.0 Test Browser");
    expect(draft.body).toContain("- JSPI: yes");
    expect(draft.body).toContain("- Web Serial: yes");
    expect(draft.body).toContain("- WebUSB: no");
    expect(draft.body).not.toContain("log line 1 ");
    expect(draft.body).toContain("log line 60");
    expect(draft.body).toContain("[build output truncated to fit GitHub URL limit]");
    expect(draft.body).not.toContain("log line 21");
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH);
    expect(new URL(url).searchParams.get("body")).toBe(draft.body);
  });

  it("truncates an edited body so the URL stays under the limit", () => {
    const url = buildIssueUrl("Bug report", "b".repeat(20_000));
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH);
    expect(new URL(url).searchParams.get("body")).toContain("[truncated to fit GitHub URL limit]");
  });
});
