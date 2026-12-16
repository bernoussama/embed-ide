import { useEffect, useState } from "react";
import {
  MAX_ISSUE_URL_LENGTH,
  buildIssueDraft,
  buildIssueUrl,
  type IssueReportInput,
} from "../feedback/issue-report.ts";
import { Button, IconButton, TextInput } from "../ui/primitives.tsx";
import { CloseIcon } from "./icons.tsx";

interface ReportIssueDialogProps {
  report: IssueReportInput;
  onClose: () => void;
}

/** Editable GitHub issue draft; opens a prefilled new-issue URL in a new tab. */
export function ReportIssueDialog({ report, onClose }: ReportIssueDialogProps) {
  const [draft] = useState(() => buildIssueDraft(report));
  const [title, setTitle] = useState(draft.title);
  const [body, setBody] = useState(draft.body);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const openIssue = () => {
    const url = buildIssueUrl(title, body);
    window.open(url, "_blank", "noopener,noreferrer");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-issue-title"
        className="flex max-h-[90vh] w-full max-w-[720px] flex-col rounded-card border border-border-strong bg-raised p-5 text-fg shadow-popover"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="report-issue-title" className="text-xl font-bold text-fg-bright">
              Report a problem
            </h2>
            <p className="mt-1 text-sm text-fg-muted">
              Review and edit this text before it opens a new issue on GitHub.
            </p>
          </div>
          <IconButton label="Close report dialog" onClick={onClose}>
            <CloseIcon size={15} />
          </IconButton>
        </div>

        <div className="mt-4 flex min-h-0 flex-col gap-1.5">
          <label
            htmlFor="report-issue-title-input"
            className="text-label font-semibold text-fg-muted uppercase"
          >
            Title
          </label>
          <TextInput
            id="report-issue-title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="mt-3 flex min-h-0 flex-col gap-1.5">
          <label
            htmlFor="report-issue-body"
            className="text-label font-semibold text-fg-muted uppercase"
          >
            Issue body
          </label>
          <textarea
            id="report-issue-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            spellCheck={false}
            className="h-[42vh] min-h-52 w-full resize-y rounded-ctl border border-border-strong bg-input px-2.5 py-2 font-mono text-xs leading-relaxed text-fg outline-none focus:border-accent"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <span className="text-xs text-fg-muted">
            Build output is limited to the last 40 lines, and long logs are trimmed to keep the link
            under {MAX_ISSUE_URL_LENGTH.toLocaleString()} characters.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={openIssue}>
              Open GitHub issue
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
