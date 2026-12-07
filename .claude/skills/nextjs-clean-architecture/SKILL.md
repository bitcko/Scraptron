---
name: nextjs-clean-architecture
description: >-
  Scaffold and review Next.js (App Router, React 19, TypeScript) apps built with
  Clean Architecture + MVVM: pure-TS domain, repository interfaces with remote and
  local implementations, a composition root for DI, view-model hooks, a Result
  type, zod validation, TanStack Query, next-intl and design-token theming. Use
  when creating a Next.js feature, wiring repositories / view-models, enforcing
  layer boundaries, or reviewing Next.js code against this architecture.
---

# Next.js Clean Architecture + MVVM

Clean Architecture + MVVM for the Next.js App Router. Core ideas: strict layers, interfaces over implementations, typed errors with no user-facing
strings in the domain, async UI state kept out of entity state, no hardcoded
strings or colors in components.

> **Alias:** examples import `@/...` (maps to `src/`). Match your `tsconfig.json` `paths`.

## When to use

- Start a Next.js app with a layered architecture.
- Add a feature (entity → repository → view-model → screen → route).
- Wire dependency injection (composition root).
- Review Next.js code for layer-boundary, server/client-boundary or state violations.

## Layer model

```
Presentation (features/, ui/, app/) ─────► Domain  (models · errors · Result · services)
                                              ▲
Data (data/) ─────────────────────────────────┘   (implements domain-owned interfaces)
Composition (composition/) wires Data into Presentation.
```

| Layer            | May import                                           | Must NOT import                                    |
| ---------------- | ---------------------------------------------------- | -------------------------------------------------- |
| **domain/**      | `zod`, other `domain/`                               | `react`, `next/*`, `data/`, `features/`, `fetch`   |
| **data/**        | `domain/`, `fetch`, `zod`, `server-only` (if secret) | `react`, `features/`, `ui/`, `app/`                |
| **composition/** | `domain/`, `data/`, `config/`                        | `features/`, `ui/`                                 |
| **features/**    | `domain/`, `composition/` (hooks only), `ui/`, `i18n/`, `react`, `next/*` | `data/**/*.impl.ts`, `data/services/`, raw `fetch` |
| **ui/**          | `react`, `ui/tokens`, `i18n/`                        | `domain/` business rules, `data/`, `composition/`  |
| **app/**         | `features/`, `composition/` (server container), `i18n/` | business logic, `data/*.impl.ts`                |

## Non-negotiable rules

**Layer boundaries**
1. No business logic in components. Components render state and emit events; decisions live in the view-model hook or a domain service.
2. No `fetch`/API calls in components. Flow is `RemoteService → Repository → ViewModel → Component`.
3. Never import `*.impl.ts`, `*.local.ts` or `data/services/` outside `data/` and `composition/`. Consume the interface via the container.
4. `domain/` is plain TypeScript: no React, no Next, no `fetch`, no `process.env`.
5. Domain does not know HTTP, cookies or storage. Parsing a wire shape with a zod schema is allowed; calling the network is not.

**State management**
6. Async actions use `useCommand` (idle/running/success/error) — never ad-hoc `isLoading`/`isError` booleans inside entity state.
7. Entity/state types are `readonly` and immutable; update by returning a new object. Discriminated unions for variants.
8. Server data is fetched in Server Components via the server container, or on the client via TanStack Query inside a view-model hook. No `useEffect` + `fetch`.
9. Each feature has one view-model hook `useXxxViewModel` that exposes state + commands. Components never touch repositories directly.
10. `'use client'` goes on the smallest leaf that needs it. Pages and layouts stay Server Components.

**Errors**
11. Every fallible domain/data operation returns `Result<T>` (`ok`/`err`) — repositories do not throw.
12. Domain errors carry an `AppErrorCode`, never a user-facing string. Map code → i18n key in one place (`ui/error-message.ts`).
13. `ApiError` (HTTP facts) never leaves `data/`. Never render `technicalDetails`; log them server-side.

**Localization**
14. No hardcoded user-facing strings — use `next-intl` (`useTranslations` / `getTranslations`).
15. Add each new key to every `src/i18n/messages/<locale>.json` in the same change.

**Theme**
16. No hardcoded colors, font sizes, spacing or radii in components — use design tokens (CSS variables / Tailwind theme keys that read them).
17. New tokens go in `ui/tokens/` (`tokens.css` + `tokens.ts`), light and dark together.

**Routing**
18. No string-literal paths — use `routes` from `@/lib/routes`.
19. View-models do not call `router.push`. They change state; the screen or `middleware.ts` reacts. Programmatic navigation lives in the component.
20. Auth guard is `src/middleware.ts` calling a pure `resolveAuthRedirect()` that is unit-tested.

**Server/client boundary**
21. Anything using secrets or `cookies()` imports `server-only`. Secrets never get a `NEXT_PUBLIC_` prefix.
22. Props crossing Server → Client must be serializable (no class instances, functions or `Date` you didn't intend).

**Testing**
23. Test view-models and components with the real hook plus a fake repository passed through `AppProviders`.
24. Use `renderApp()` from `test/helpers/render-app.tsx` (providers + intl + query client).

## Adding a feature (overview)

For entity `Article`:

1. `domain/models/article/article.ts` — zod schema + inferred type.
2. `domain/repositories/article-repository.ts` — interface returning `Promise<Result<T>>`.
3. `data/services/remote/article-remote-service.ts` — returns raw `unknown` JSON as `Result<unknown>`.
4. `data/repositories/article/article-repository.impl.ts` — parses with the schema, maps errors to `AppError`.
5. `data/repositories/article/article-repository.local.ts` — in-memory stub for dev/tests.
6. `composition/container.ts` — register the repository (one line).
7. `features/articles/use-articles-view-model.ts` — state + commands.
8. `features/articles/components/articles-screen.tsx` — presentational.
9. `app/[locale]/articles/page.tsx` + entry in `lib/routes.ts`.
10. Strings in every `messages/<locale>.json`.
11. Test under `features/articles/__tests__/`.

Run `node scripts/scaffold-feature.mjs Article` to generate 1–8 as stubs.
Full code for each step: **`reference/add-feature.md`**.

## Project structure

```
src/
├── app/                         # routes only — thin pages, layouts, route handlers
│   └── [locale]/articles/page.tsx
├── middleware.ts                # auth redirect + locale
├── config/env.ts                # zod-validated env, server and public split
├── lib/routes.ts                # route constants
├── composition/
│   ├── container.ts             # createContainer(): wires data → domain interfaces
│   ├── server.ts                # getServerContainer() (cached per request)
│   └── providers.tsx            # <AppProviders container={...}> client context + QueryClient
├── domain/
│   ├── result.ts
│   ├── errors/                  # AppError, AppErrorCode
│   ├── models/<entity>/         # zod schema + type
│   ├── repositories/            # interfaces (the contracts)
│   └── services/                # pure domain services
├── data/
│   ├── http/                    # http-client.ts (fetch wrapper, auth, refresh), api-error.ts
│   ├── services/remote/         # one file per API area, returns raw JSON
│   └── repositories/<entity>/   # *.impl.ts and *.local.ts
├── features/<feature>/
│   ├── use-<feature>-view-model.ts
│   ├── components/
│   └── __tests__/
├── ui/{atoms,molecules,organisms,tokens}/   # design system, no business logic
│   └── error-message.ts         # AppErrorCode → i18n key
└── i18n/{request.ts,messages/en.json,...}
```

## Reference files

- **`reference/architecture.md`** — stack, error model, Result, useCommand, DI, routing, theme, i18n, server/client boundary, data flow.
- **`reference/add-feature.md`** — 11-step walkthrough with copy-paste code.
- **`reference/review-checklist.md`** — pre-submit checklist.
- **`scripts/scaffold-feature.mjs`** — generates a feature's stub files from a name.
