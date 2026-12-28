# Web app (`web/`)

React 19 + Vite + TypeScript, Tailwind 4, TanStack Query, zod 4, use-intl. Clean Architecture + MVVM.

```bash
npx tsc -b --noEmit      # typecheck
npm run lint             # oxlint, no warnings allowed (.oxlintrc.json)
npx vitest run           # tests (jsdom, in-memory repositories)
npx vite build           # dist/, which `scraptron serve` serves on :4780
npm run dev              # Vite on :5173 against the API on :4780 (`scraptron serve --dev`)
VITE_DATA_MODE=local npm run dev   # UI on in-memory data, no API
VITE_DATA_MODE=local VITE_DEMO=1 npm run dev   # the same, with sample projects, agents, tasks and a chat, and made-up numbers on the Usage page
```

The public landing page is its own Next.js app in `../landing/`. It imports the office scene's modules (`features/office/scene/*`) from here, so keep them free of React and of this app's other code.

## Layers (dependencies point down only)

```
src/app/app.tsx          routes → one feature screen each (every screen but the new chat is lazy-loaded)
src/features/<x>/        use-<x>-view-model.ts (queries, commands) + components/ (presentational)
src/composition/         container.ts (in-memory repositories: tests, demo), container.remote.ts (the server's), providers.tsx (Query, i18n, confirm, toasts, live events)
src/domain/              models/ (zod schemas + types), repositories/ (interfaces), services/ (pure functions), result.ts
src/data/                http/ (client, event stream), services/remote/ (raw JSON calls), repositories/*.impl.ts (parse with zod) and *.local.ts (in memory)
src/ui/                  atoms, molecules, organisms, markdown.tsx, format.ts, theme.ts
src/i18n/messages/en.json  every user-facing string
src/lib/routes.ts        paths; pages under /settings, and MOVED_TO_SETTINGS (old addresses, kept for good)
```

- **A repository** returns `Result<T>` (`ok` / `err`) and never throws. It parses with the zod schema (`parseWith(..., Schema)`).
- **A view model** reads with `useQuery({ queryKey, queryFn: async () => unwrap(await repo.x()) })`. It writes with `useAction(fn, successText?)` from `features/shared/use-action.ts`: on error it shows a toast, and afterwards it refreshes every query. It returns `undefined` when the call failed.
- **Components** get data and callbacks from the view model and call no repository directly. Small features that only read (the memory panel) may use `useRepositories()` + `useQuery`.
- **Live updates:** `features/shared/live.tsx` opens one SSE stream (`/api/events`) and refreshes query keys by event type (`session`, `plan`, `worker`, `notification`…). `useLiveEvent(fn)` and `useLiveConnected()` (`features/shared/live-context.ts`) let a screen react, e.g. the chat reduces `delta` / `message` / `queue` events into the open session (`domain/services` `reduceSession`).

## Adding something end to end

The `web-feature` skill (`.claude/skills/web-feature`) has the full recipe:
1. A zod schema and type in `domain/models/index.ts`.
2. A method on the interface in `domain/repositories/index.ts`.
3. The remote call in `data/services/remote/*.ts`, the impl in `*.impl.ts`, and the in-memory version in `*.local.ts`, with the same rules as the server.
4. Wiring if it's a new repository: the in-memory one in `composition/container.ts`, the remote one in `composition/container.remote.ts` (a normal build leaves the in-memory side out, so keep remote imports out of `container.ts`).
5. The view model or hook, then the component.
6. Strings in `en.json` under a namespace, used with `useTranslations('Ns')`.
7. A test in `src/features/shared/__tests__/` using `renderApp(ui, { db, people, notifications })` from `src/test/render-app.tsx`.

## UI kit and style

- **One height:** every button, input, dropdown and picker is `h-8` (32 px), whatever its `size` (`sm` only means smaller text and padding). Don't set another height on one. A link that acts as a button takes `buttonLook({ variant, size })` from `ui/atoms/button-look.ts`. A button in a row with Fields goes in `<BesideField>` with the row `items-start`, so a hint or an error under a field doesn't move it. A Field around several controls (a check list, colour swatches) needs `group`: a plain Field is a `<label>`, and a click on its words would press the first control.
- **Atoms:** Button (`variant` secondary (default) / primary / ghost / danger, `size` sm / md / icon, `loading`; default type is a plain button), Input, Textarea, PasswordInput, CodeInput, Switch, Badge (`tone`), Spinner (`label`), Avatar.
- **Molecules:** Field (label + hint + error), Card, CardHeader (`title`, `sub`, `action`; wraps on narrow cards), PageHeader (`actions`), Empty, StatCard, CheckList, Combobox (searchable select: `value`, `onChange`, `options` of `{ value, label, hint?, group?, icon?, keywords?, disabled? }`, `size`; always has a search box), Select (the same searchable list, written like a native `<select>`: `<option>` children, `onChange(e)`, `register`; a hidden native select holds the value, and `h-8` in its class gives it the smaller text of toolbars). Every dropdown is one of these two; there is no native select. Use Combobox for options with icons, hints or groups (`agentOption` / `projectOptions` in `features/shared/options.tsx`; in react-hook-form, wrap it in `Controller`) and Select for plain lists. Their lists (and AvatarPicker's) float with `position: fixed` through `ui/molecules/floating.tsx`, inside the dialog's element when in one, so a scrolling dialog body never cuts them off; keep `transform` off the dialog. In tests pick with `choose(user, box, labelOrValue)` from `src/test/choose.ts`, and read the value from the box's `data-value`.
- **Dates and times:** `DatePicker` (`YYYY-MM-DD`), `TimePicker` (`HH:mm`; `step={60}` for hours only) and `DateTimePicker` (a day with an optional time) from `ui/molecules`; never a native `type="date"`. They take a `label` and name themselves, so wrap them in `<Field group>`. A task's `due_at` goes through `dueValue` / `dueIso` / `dueText` (`domain/services/due.ts`): noon UTC means "that day, any time".
- **Formatted text:** `RichTextEditor` (`ui/rich-text/editor.tsx`, in `<Field group>`) for writing and `RichTextField` (`field.tsx`) for a text you read and click to edit, with its own Save when it gets `onSave`; `RichTextView` only reads. The value is Markdown. The editor is `contentEditable` with `execCommand`; `markdown-dom.ts` converts both ways (built node by node, never from an HTML string) and keeps what it can't edit (tables, images) as written. jsdom has no `execCommand`: tests type plain text, and formatting is checked in a real browser.
- **Tabs** (`ui/molecules/tabs.tsx`) split a long page; the project page keeps its open one in `?tab=`, so a link to a section adds it (notifications do).
- **Forms:** always react-hook-form: `register` with `validate` rules that return the message (reuse `domain/services` checks: `checkName`, `checkEmail`, `checkModel`…), `mode: 'onTouched'`, the error in `Field`'s `error`, `aria-invalid` on the input, and `loading` on the submit button. Let the button submit and show what is wrong rather than staying disabled.
- **Organisms:** Dialog (`title`, `description`, `wide`, `full` for two columns, `closeLabel`; the title stays put and only the body scrolls), DialogFooter (sticks to the dialog's bottom; put it last in the dialog or its form), `useConfirm()` from `ui/organisms/confirm.ts` (`await confirm({title, body, confirm, cancel, danger})`), Toaster.
- **Colours** are tokens only: `bg`, `surface`, `surface-2`, `line`, `fg`, `muted`, `accent`, `accent-soft`, `accent-fg`, `ok`, `warn`, `danger`, `danger-fg` (e.g. `bg-surface-2`, `text-muted`, `border-line`). Light and dark both work through `index.css`; the brand values come from `design/scraptron/README.md`. `ui/__tests__/theme.test.ts` reads `index.css` and fails when a text colour is under 4.5:1 on `bg`, `surface` or `surface-2`, so check a new token there.
- **Logo:** `ui/logo.tsx` has `Mark`, `Wordmark` and `Logo`, and the outline `MARK` (the office draws it on the deck's floor). Don't redraw the mark elsewhere.
- Icons come from `lucide-react`; it has no brand icons (use GitPullRequest for GitHub).
- **Accessibility:** every icon-only button has an `aria-label`, inputs sit in a `Field` or have an `aria-label`, and keyboard focus stays visible. Tests find elements by role and label, so keep them meaningful.
- **Agent text** is rendered only through `ui/markdown.tsx` (safe React nodes, checklists that can be ticked and sent back, code with Copy, images on click). Never use `dangerouslySetInnerHTML`.

## Gotchas

- **A `.tsx` file exports components only** (oxlint `only-export-components`, for fast refresh). Hooks, contexts and helpers go in a `.ts` file next to it (`use-repo-check.ts`, `live-context.ts`, `ui/organisms/confirm.ts`); pure functions go in `domain/services`. Don't re-export them from a component file.
- **Don't copy props or query data into state with `useEffect`** (oxlint `set-state-in-effect`). Derive the value while rendering, or reset the state when the source changes, in render, behind a check:
  `const [shown, setShown] = useState(src); if (shown !== src) { setShown(src); setDraft(src) }`.
  An effect is for an outside system: react-hook-form's `reset` when a dialog opens, DOM measuring, `localStorage` writes. Wrap such an effect in `/* oxlint-disable react/set-state-in-effect */ … /* oxlint-enable … */` with a comment saying why.
- **Read form values with `useWatch({ control, name })`**, not `watch()`.

- **Tools** (`features/tools/`): MCP servers and skills live in `AgentRepository` (`mcpServers`, `skills`, `set…Uses`); `UsesPicker` is the shared agents/teams/projects checklist. Secrets are write-only: the API returns `secret_names`.

- **Agent tools** come from `PROVIDERS` in `domain/models` (the server's `tools::Tool`). What differs by tool lives in `Record<Provider, …>` maps (`TOOL_INFO`, the badge look, hint keys), so adding a tool fails the type check until each is filled in. Don't write `'claude' | 'codex'` or `provider === 'codex'`.

- **The first load** has one loading screen (`FirstLoad`, around everything in `AuthGate`). It stays while the first page says it is loading: `QueryState` and the lazy screens' fallback do that with `useHoldFirstLoad`, so a page that shows its own `LoadingSkeleton` without `QueryState` opens with that skeleton.
- `useAction` refreshes everything after a write. In local mode no live events arrive, so tests rely on that refresh.
- jsdom has no `scrollTo`; call it as `el.scrollTo?.(...)`.
- **The board** (`features/tasks/components/kanban-board.tsx` and the files beside it: `lane-board.tsx`, `board-column.tsx`, `board-toolbar.tsx`, …; `@dnd-kit`): a card's pointer listener is on the whole card, its keyboard listener on its handle only (so Space on the card's open button still opens it). Left/Right use `boardKeys` (`board-helpers.ts`), not the stock `sortableKeyboardCoordinates`. Where a drop lands is the pure `dropTarget` in `use-board.ts` (jsdom has no layout, so tests drive moves through it and the selection bar's **Move to…**). The card has no status select.
- Never nest a `<form>` in another (the folder picker sits inside the project form, so it uses a div and Enter keys).
- The confirm dialog is a normal `dialog` role named by its title (in tests: `findByRole('dialog', { name: '…' })`).
- `Field` wraps its children in a `<label>`, so buttons inside a Field are part of the label. `getByLabelText` still works by the label text.
- The office (`features/office/scene/`, three.js) is large and lazy-loaded; keep three.js imports inside `features/office`. `office-scene.ts` builds rooms, desks, the command deck, lights and camera; `station.ts` the space and the hull; `robot.ts` builds and poses a robot (at a desk, with a mug, or standing with a paddle); `lounge.ts` decides who rests where in the lounge; `robot-shape.ts` picks its head from the agent's name (the hexagon is the manager's only).
- **The office's `Kit`** (`scene/kit.ts`) caches geometries (`G`), materials (`std`, `glow`) and textures (`T`) by key, and disposes them once at the end. Use it for anything repeated. Whatever an office makes for itself (per-room materials, sign textures) is freed by `disposeTree` when the rooms change; never dispose a kit piece yourself (`kit.owns(x)` tells).
- jsdom has no WebGL: screen tests mock `scene/office-scene` (see `office/__tests__/office-screen.test.tsx`).
