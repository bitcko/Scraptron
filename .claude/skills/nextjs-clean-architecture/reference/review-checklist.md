# Pre-Submit Review Checklist — Next.js

## Domain
- [ ] Entity is a zod schema + inferred `Readonly` type.
- [ ] No `react`, `next`, `fetch` or `process.env` import in `domain/`.
- [ ] Repository contract is an interface in `domain/repositories/` returning `Promise<Result<T>>`.
- [ ] New `AppErrorCode` added if a new failure kind is needed (no user-facing text).

## Data
- [ ] Remote service returns `Result<unknown>` — not domain models.
- [ ] Repository impl validates with the zod schema; `ZodError` → `AppError('parse')`.
- [ ] Repository impl never throws; every failure is an `AppError`.
- [ ] `ApiError`/HTTP details do not leave `data/`.
- [ ] A local/in-memory repository exists.
- [ ] Anything touching secrets/cookies imports `server-only`.

## Composition
- [ ] Repository registered in `createContainer` for both `remote` and `local`.
- [ ] No `new XxxRepositoryImpl` outside `composition/` and tests of `data/`.

## Presentation
- [ ] One `useXxxViewModel` per feature; components don't touch repositories.
- [ ] Writes use `useCommand` (or `useActionState`) — no loose `isLoading` booleans.
- [ ] Reads use a Server Component or TanStack Query — no `useEffect` + `fetch`.
- [ ] `'use client'` only on leaves that need it; pages/layouts are Server Components.
- [ ] Server→Client props are serializable.
- [ ] No `router.push` in the view-model.
- [ ] No hardcoded colors, px sizes or strings in components.

## Routing
- [ ] Path added to `lib/routes.ts`; no string-literal paths.
- [ ] Public vs authenticated decided in `resolveAuthRedirect`.
- [ ] Server Actions / route handlers re-check auth (middleware is not enough).

## Localization
- [ ] Keys added to every `messages/<locale>.json`.
- [ ] Errors rendered via `errorMessageKey`, never `error.message`/`technicalDetails`.
- [ ] Logical CSS properties (`ms-`, `ps-`, `text-start`) so RTL works.

## Env & security
- [ ] New env var added to `config/env.ts` schema.
- [ ] Nothing secret has a `NEXT_PUBLIC_` prefix.

## Testing
- [ ] Test uses `renderApp()` with a fake/local repository (not mocked `fetch` in UI tests).
- [ ] Loading, error and empty states covered.
- [ ] Pure guards/services unit-tested.
- [ ] `typecheck`, `lint`, `test` all green.
