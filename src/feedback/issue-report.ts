export const ISSUE_BASE_URL = "https://github.com/bernoussama/embed-ide/issues/new";
/** Stay under GitHub's URL limit with some headroom. */
export const MAX_ISSUE_URL_LENGTH = 8000;
export const MAX_BUILD_OUTPUT_LINES = 40;
const TRUNCATED_SUFFIX = "\n\n[truncated to fit GitHub URL limit]";

export interface IssueReportInput {
  appVersion: string;
  commit?: string;
  userAgent: string;
  jspi: boolean | null;
  webSerial: boolean | null;
  webUsb: boolean | null;
  board: string;
  buildLog: string;
}

export interface IssueReportDraft {
  title: string;
  body: string;
}

/** Returns the last `maxLines` lines of `text`, ignoring one trailing newline. */
export function lastLines(text: string, maxLines: number): string {
  if (maxLines <= 0) return "";
  const normalized = text.replace(/\r\n?/g, "\n");
  const trimmed = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  if (trimmed.length === 0) return "";
  return trimmed.split("\n").slice(-maxLines).join("\n");
}

function supportLabel(value: boolean | null): string {
  return value === null ? "unknown" : value ? "yes" : "no";
}

function appLabel(input: IssueReportInput): string {
  const parts: string[] = [];
  if (input.appVersion.trim()) parts.push(`v${input.appVersion.trim().replace(/^v/i, "")}`);
  if (input.commit?.trim()) parts.push(`(${input.commit.trim()})`);
  return parts.join(" ") || "unknown";
}

function buildBody(input: IssueReportInput, buildOutput: string): string {
  return [
    "### What happened",
    "<!-- Describe what went wrong, what you expected, and steps to reproduce. -->",
    "",
    "### Environment",
    `- App: ${appLabel(input)}`,
    `- Board: ${input.board.trim() || "unknown"}`,
    `- Browser: ${input.userAgent.trim() || "unknown"}`,
    `- JSPI: ${supportLabel(input.jspi)}`,
    `- Web Serial: ${supportLabel(input.webSerial)}`,
    `- WebUSB: ${supportLabel(input.webUsb)}`,
    "",
    `### Build Output (last ${MAX_BUILD_OUTPUT_LINES} lines)`,
    "```text",
    buildOutput,
    "```",
    "",
  ].join("\n");
}

function makeIssueUrl(title: string, body: string): string {
  return `${ISSUE_BASE_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

export function buildIssueUrl(
  title: string,
  body: string,
  maxLength = MAX_ISSUE_URL_LENGTH,
): string {
  const url = makeIssueUrl(title, body);
  if (url.length <= maxLength) return url;

  let bodyLow = 0;
  let bodyHigh = body.length;
  while (bodyLow < bodyHigh) {
    const mid = Math.ceil((bodyLow + bodyHigh) / 2);
    const candidate = `${body.slice(0, mid)}${TRUNCATED_SUFFIX}`;
    if (makeIssueUrl(title, candidate).length <= maxLength) {
      bodyLow = mid;
    } else {
      bodyHigh = mid - 1;
    }
  }
  let truncatedTitle = title;
  const truncatedBody = `${body.slice(0, bodyLow)}${TRUNCATED_SUFFIX}`;
  if (makeIssueUrl(truncatedTitle, truncatedBody).length > maxLength) {
    let titleLow = 0;
    let titleHigh = title.length;
    while (titleLow < titleHigh) {
      const mid = Math.ceil((titleLow + titleHigh) / 2);
      if (makeIssueUrl(title.slice(0, mid), truncatedBody).length <= maxLength) {
        titleLow = mid;
      } else {
        titleHigh = mid - 1;
      }
    }
    truncatedTitle = title.slice(0, titleLow);
  }
  return makeIssueUrl(truncatedTitle, truncatedBody);
}

/** Builds the editable issue title and body, trimming the build log to fit the URL budget. */
export function buildIssueDraft(input: IssueReportInput): IssueReportDraft {
  const title = "Bug report";
  const initialLog = lastLines(input.buildLog, MAX_BUILD_OUTPUT_LINES).trimEnd();
  let buildOutput = initialLog || "(no build output)";
  let body = buildBody(input, buildOutput);

  if (makeIssueUrl(title, body).length > MAX_ISSUE_URL_LENGTH) {
    const marker = "[build output truncated to fit GitHub URL limit]\n";
    const keepTail = (chars: number): string => {
      const tail = buildOutput.slice(Math.max(0, buildOutput.length - chars));
      if (chars >= buildOutput.length) return buildOutput;
      const firstNewline = tail.indexOf("\n");
      return firstNewline >= 0 ? tail.slice(firstNewline + 1) : tail;
    };
    let low = 0;
    let high = buildOutput.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = `${marker}${keepTail(mid)}`;
      if (makeIssueUrl(title, buildBody(input, candidate)).length <= MAX_ISSUE_URL_LENGTH) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    buildOutput = `${marker}${keepTail(low)}`;
    body = buildBody(input, buildOutput);
  }

  return { title, body };
}
