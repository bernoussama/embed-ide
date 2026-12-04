# embed-ide

Browser-based, cross-platform embedded IDE powered by `unkernel` (Linux in WebAssembly with Web Serial / WebUSB passthrough).

## UI design system

Read `docs/design-system.md` before any UI change. Style only with the tokens in `src/styles.css` and the primitives in `src/ui/primitives.tsx`. No raw hex or default Tailwind palette classes; `src/ui/design-system.test.ts` enforces this.

## Agent skills

### Issue tracker

GitHub Issues on `bernoussama/embed-ide` via `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default 5 canonical triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` + `docs/adr/`). See `docs/agents/domain.md`.
