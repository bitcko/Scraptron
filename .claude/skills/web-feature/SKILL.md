---
name: web-feature
description: Add or change a Scraptron web screen or control the project's way - zod model, repository interface with remote and in-memory versions, container wiring, view model, components from the UI kit, en.json strings, live events and a vitest test. Use for any change under web/src.
---

# Web feature (React, MVVM)

Read `web/AGENTS.md` first (layers, UI kit, gotchas).

## 1. Data, bottom up

1. **Model** (`domain/models/index.ts`):

```ts
export const ThingSchema = z.object({ id: z.string(), name: z.string(), note: z.string().default(''), done_at: z.string().nullable().default(null) })
export type Thing = z.infer<typeof ThingSchema>
```

   Give fields the server may leave out a `.default()`. For enums that may grow, use `.catch(fallback)`.
2. **Interface** (`domain/repositories/index.ts`): add a method to the right repository, returning `Promise<Result<T>>`.
3. **Remote** (`data/services/remote/*-remote-service.ts`): `things = () => this.http.request('GET', '/things')`. Encode query values (`encodeURIComponent` or `URLSearchParams`).
4. **Impl** (`data/repositories/*.impl.ts`): `things = async () => parseWith(await this.s.things(), z.array(ThingSchema))`, or `toVoid(...)` for no body.
5. **Local** (`data/repositories/*.local.ts`): the same behaviour in memory, including the server's main refusals (`invalid(...)`, `notFound(...)`). Tests and `VITE_DATA_MODE=local` run on it.
6. **Container** : wire the in-memory repository in `composition/container.ts`, and the server's one and the `Container` type in `composition/container.remote.ts`.

## 2. View model and components

- Add the hook in `features/<x>/use-<x>-view-model.ts`:
  - reads use `useQuery` with a stable `queryKey` (e.g. `['things', filter]`);
  - writes use `useAction(async (...) => unwrap(await repo.x(...)), () => t('saved'))`.
- **Live updates:** if the server emits an event for it, refresh the key in `features/shared/live.tsx`, or reduce it in place with `useLiveEvent`. Add the event to the `LiveEvent` union.
- **Components** are built from the UI kit (`ui/atoms`, `ui/molecules`, `ui/organisms`) and the colour tokens. Forms use react-hook-form with `Field` for label, hint and error. Ask before anything destructive with `useConfirm()`.
- A new page needs a route in `lib/routes.ts` and `app/app.tsx`, plus a menu item: daily work in `features/shell/app-shell.tsx`, everything else in Settings' menu (`GROUPS` in `features/shell/settings-nav.tsx`).

## 3. Words

- Every visible string goes in `i18n/messages/en.json` under a namespace and is used through `useTranslations('Ns')`. Plurals use ICU: `{n, plural, one {# note} other {# notes}}`.
- Write for the person: say what happens, in sentence case, with no jargon. Buttons are verbs ("Add note", "Send now"). Errors say what went wrong and what to do. An empty state says what will show up there and how to start.
- Icon-only buttons get `aria-label` and `title`.
- **Quick guide:** a new page's `PageHeader` takes `guide={<PageGuide page="…" />}`; add the page to `GUIDE_DOCS` (`features/shared/guides.ts`, with its docs page) and its `tip` and `steps` to `Guides.pages` in `en.json`. A change to a page's buttons or steps changes its guide too, and its landing docs page (`finish-change`).

## 4. Test

Add a test in `src/features/shared/__tests__/<feature>.test.tsx`:

```tsx
const user = userEvent.setup()
const { container } = renderApp(<ThingScreen />)            // or { db, people, notifications } fixtures
await user.click(await screen.findByRole('button', { name: 'Add note' }))
expect(await screen.findByText('Saved')).toBeInTheDocument()
```

- Find things by role and label, as a person would.
- Check the result on the in-memory repository too, e.g. `(container.memory as LocalMemoryRepository).notes`.
- Cover the empty state, the main path and one refusal.

## 5. Check

```bash
cd web && npx tsc -b --noEmit && npx vitest run && npx vite build
```

For how it looks, take light and dark screenshots on a throwaway server (`live-check`). Then follow `finish-change`.
