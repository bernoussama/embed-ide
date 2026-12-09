# Design system

embed-ide uses VS Code's Dark Modern look with the floating-card chrome from recent VS Code releases. All UI is built from two sources:

- **Tokens**: `@theme` in [`src/styles.css`](../src/styles.css). Tailwind's default palette is cleared, so only these colors exist as utilities.
- **Primitives**: [`src/ui/primitives.tsx`](../src/ui/primitives.tsx).

`src/ui/design-system.test.ts` fails if a `.tsx` file uses an arbitrary hex class (`bg-[#1f1f1f]`) or a default-palette class (`text-rose-400`).

## Rules

1. Style with token utilities (`bg-card`, `text-fg-muted`, `border-border`, `rounded-card`). Need a color that doesn't exist? Add a token to `@theme` with a comment saying what it's for. Don't inline it.
2. Reach for a primitive before writing markup. If the same markup appears twice, add a primitive.
3. Opacity modifiers on tokens are fine (`bg-accent/15`, `border-err/30`).
4. One `primary` button per view: the main action (Build & Flash). Everything else is `secondary` or `ghost`.
5. Icons come from `src/components/icons.tsx` (stroke, `currentColor`). Icon-only buttons use `IconButton`, which requires a `label`.
6. The Monaco theme in `MonacoCanvas.tsx` takes hex strings by API. Keep them in sync with the tokens by hand.

## Tokens

| Group      | Tokens                                                     | Use                                                           |
| ---------- | ---------------------------------------------------------- | ------------------------------------------------------------- |
| Surfaces   | `chrome` `card` `raised` `input`                           | window background, panels, popovers/dialogs, controls         |
| States     | `hover` `list-inactive` `list-active`                      | row hover, selected row (unfocused / focused)                 |
| Lines      | `border` `border-strong`                                   | card and divider lines, control outlines                      |
| Text       | `fg` `fg-bright` `fg-muted` `fg-dim`                       | body, emphasis, secondary, disabled/timestamps                |
| Accent     | `accent` `accent-hover` `accent-fg`                        | primary action, focus, selection; `accent-fg` for accent text |
| Semantic   | `ok` `warn` `err` `info`                                   | status dots, build results, diagnostics                       |
| File types | `lang-*`                                                   | file badges (`fileExtensionBadge`)                            |
| Radius     | `rounded-card` (8px) `rounded-ctl` (4px)                   | panels / controls                                             |
| Type       | `font-ui` `font-mono` `text-ui` (13px) `text-label` (11px) | UI text, code and values, body, uppercase headers             |
| Elevation  | `shadow-popover`                                           | popovers, quick open, dialogs                                 |

## Layout

The window is `bg-chrome`. Workbench parts are separate `Panel`s with a 6px gap (`gap-1.5`, `p-1.5`):

```
┌ title bar (40px, chrome): logo · workspace actions · command center · layout toggles ┐
│ ┌ Panel: primary sidebar ┐ ┌ Panel: editor ┐                    ┌ Panel: Hardware ┐ │
│ │ view switcher row      │ │ tabs/crumbs   │                    │ board dashboard │ │
│ │ ViewHeader + content   │ └───────────────┘                    │ tiles, sections │ │
│ │                        │ ┌ Panel: bottom panel ┐              │                 │ │
│ └────────────────────────┘ └─────────────────────┘              └─────────────────┘ │
└ status bar (24px, chrome, no fill; accent pill for the board connection) ───────────┘
```

Each pane component renders only its contents. The workbench owns sizes and wraps each pane in a `Panel`.

## Primitives

| Component               | Use                                                         |
| ----------------------- | ----------------------------------------------------------- |
| `Panel`                 | floating card for a workbench part                          |
| `ViewHeader`            | 35px uppercase view title with actions                      |
| `Section`               | collapsible sidebar section with `meta` and hover `actions` |
| `PropertyRow`           | label/value row inside a `Section`                          |
| `StatTile`              | dashboard number with label and detail                      |
| `Meter`                 | usage bar (flash, SRAM)                                     |
| `StatusDot`             | connection/VM LED (`ok`, `warn`, `err`, `neutral`)          |
| `Badge`                 | counts and short states                                     |
| `Callout`               | inline diagnostics and notices                              |
| `Button` / `IconButton` | actions                                                     |
| `Select` / `TextInput`  | form controls                                               |
| `cx`                    | class joining                                               |
