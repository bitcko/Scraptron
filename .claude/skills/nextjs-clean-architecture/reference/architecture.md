# Architecture Reference — Next.js

Deep detail for the Next.js Clean Architecture + MVVM skill. Replace `Article`
with your own entity and `@/` with your alias.

## Stack

| Concern        | Choice                                          |
| -------------- | ----------------------------------------------- |
| Framework      | Next.js App Router, React 19, TypeScript strict |
| Validation     | `zod`                                           |
| Client server-state | `@tanstack/react-query`                    |
| i18n           | `next-intl`                                     |
| Styling        | Tailwind (theme keys → CSS variables) or CSS modules over tokens |
| Testing        | `vitest`, `@testing-library/react`, `msw` (data layer only) |
| Env            | `zod`-parsed `config/env.ts`                    |

Pin versions in `package.json`. Keep `strict`, `noUncheckedIndexedAccess` on.

---

## Domain (`src/domain/`)

### Result

```ts
// domain/result.ts
export type Result<T, E = AppError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

/** Unwrap or throw — only inside a useCommand body, where the throw is caught. */
export function unwrap<T>(r: Result<T>): T {
  if (r.ok) return r.value;
  throw r.error;
}
```

### Entities

Zod schema is the single source of truth. No separate DTO layer — the schema
doubles as the parser for wire data.

```ts
// domain/models/article/article.ts
import { z } from 'zod';

export const ArticleSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  createdAt: z.coerce.date(),
});
export type Article = Readonly<z.infer<typeof ArticleSchema>>;
```

If the API shape differs a lot from the model, add a `ArticleWireSchema` plus a
mapper inside `data/` — don't bend the domain.

### Repository contracts

```ts
// domain/repositories/article-repository.ts
export interface ArticleRepository {
  list(): Promise<Result<readonly Article[]>>;
  create(input: NewArticle): Promise<Result<Article>>;
}
```

Contracts live in `domain/` (dependency inversion): `data/` depends on `domain/`,
never the reverse. (Keeping the
interface in `domain/` is what lets `domain/` import nothing outside itself.)

### Errors

```ts
// domain/errors/app-error.ts
export type AppErrorCode =
  | 'network' | 'unauthorized' | 'forbidden' | 'not_found'
  | 'validation' | 'conflict' | 'parse' | 'storage' | 'unknown';

export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    readonly technicalDetails?: string,
  ) {
    super(code); // message is the code, never shown to users
  }
}
```

Backend-agreed codes (e.g. an RFC 7807 `type` such as `vehicle_does_not_fit`)
go in a separate `ServerErrorCode` union and are matched by feature code. Changing
one is a breaking API change.

### Domain services

Pure functions/classes in `domain/services/` (e.g. `hasPermission(user, perm)`).
No I/O, easily unit-tested.

---

## Data (`src/data/`)

### HTTP client

```ts
// data/http/http-client.ts
export class HttpClient {
  constructor(private readonly baseUrl: string, private readonly tokens: TokenStore) {}

  async request(path: string, init: RequestInit = {}): Promise<Result<unknown>> {
    try {
      let res = await this.send(path, init);
      if (res.status === 401 && (await this.refresh())) res = await this.send(path, init);
      if (!res.ok) return err(await toAppError(res));
      return ok(res.status === 204 ? null : await res.json());
    } catch (e) {
      return err(new AppError('network', String(e)));
    }
  }
  // send(): attaches Authorization; refresh(): POST /auth/refresh with a bare fetch
}
```

The client owns token attach/refresh; services and repositories never do. On
refresh failure it clears tokens and the next navigation is redirected by
`middleware.ts`. `toAppError` maps status → `AppErrorCode` (`401→unauthorized`,
`404→not_found`, `422→validation`, …) and reads the problem+json `type` into
`technicalDetails`.

### Remote services (`data/services/remote/`)

One per API area. Return `Result<unknown>` — raw JSON, never domain models.

```ts
export class ArticleRemoteService {
  constructor(private readonly http: HttpClient) {}
  list() { return this.http.request('/articles'); }
  create(body: unknown) {
    return this.http.request('/articles', { method: 'POST', body: JSON.stringify(body) });
  }
}
```

### Repository implementations

```
data/repositories/article/
├── article-repository.impl.ts    # remote (real HTTP)
└── article-repository.local.ts   # in-memory stub
```

Naming: `XxxRepositoryImpl`, `LocalXxxRepository`. Impl parses with the zod schema;
a `ZodError` becomes `AppError('parse')`. Impls never throw.

---

## Presentation

### View-model hook

```ts
// features/articles/use-articles-view-model.ts
'use client';
export function useArticlesViewModel() {
  const { articles: repo } = useRepositories();
  const query = useQuery({
    queryKey: ['articles'],
    queryFn: async () => unwrap(await repo.list()),
  });
  const create = useCommand(async (input: NewArticle) => {
    unwrap(await repo.create(input));
    await queryClient.invalidateQueries({ queryKey: ['articles'] });
  });
  return { articles: query.data ?? [], load: query, create } as const;
}
```

Reads: TanStack Query (cache, dedupe, retry). Writes: `useCommand`. Query errors
are `AppError` (thrown by `unwrap`), rendered through `errorMessageKey`.

### `useCommand`

```ts
// features/shared/use-command.ts
export type CommandState<E = AppError> =
  | { status: 'idle' } | { status: 'running' }
  | { status: 'success' } | { status: 'error'; error: E };

export function useCommand<A extends unknown[]>(fn: (...a: A) => Promise<void>) {
  const [state, setState] = useState<CommandState>({ status: 'idle' });
  const execute = useCallback(async (...a: A) => {
    setState({ status: 'running' });
    try { await fn(...a); setState({ status: 'success' }); }
    catch (e) { setState({ status: 'error', error: e instanceof AppError ? e : new AppError('unknown', String(e)) }); }
  }, [fn]);
  return { ...state, execute, isRunning: state.status === 'running' } as const;
}
```

React 19 `useActionState` is fine for form submissions backed by a Server Action;
the rule is the same — no loose `isLoading` booleans in domain state.

### Server Components

Read-only pages call the server container directly and pass plain data down:

```tsx
// app/[locale]/articles/page.tsx
export default async function Page() {
  const { articles } = getServerContainer();
  const result = await articles.list();
  if (!result.ok) return <ErrorState code={result.error.code} />;
  return <ArticlesScreen initial={result.value} />;
}
```

Interactive screens are Client Components that hydrate TanStack Query from
`initial` (`initialData`) so there is no second fetch.

### Design system (`ui/`)

- **atoms** — `Text`, `Icon`, `Button`, `Checkbox`, `Spinner`.
- **molecules** — `TextField`, `SearchField`, `Select`.
- **organisms** — `Table`, `Modal`, `ConfirmDialog`, `NavDrawer`. No business logic.

---

## Composition root (`src/composition/`)

```ts
// composition/container.ts
export interface Container {
  articles: ArticleRepository;
  // one entry per repository
}

export function createContainer(opts: { mode: 'remote' | 'local' }): Container {
  if (opts.mode === 'local') return { articles: new LocalArticleRepository() };
  const http = new HttpClient(env.API_BASE_URL, tokenStore);
  return { articles: new ArticleRepositoryImpl(new ArticleRemoteService(http)) };
}
```

- **Server:** `getServerContainer()` (`cache()`-wrapped) builds one per request.
- **Client:** `<AppProviders container={createContainer(...)}>` supplies it via
  context; `useRepositories()` reads it.
- **Local dev / tests:** `NEXT_PUBLIC_DATA_MODE=local` or a hand-built container
  with fakes. No conditional logic in business code.

---

## Routing

```ts
// lib/routes.ts
export const routes = {
  login: '/',
  home: '/home',
  articles: '/articles',
  article: (id: string) => `/articles/${id}`,
} as const;
```

```ts
// auth guard — pure and unit-tested
export function resolveAuthRedirect(opts: {
  authenticated: boolean; pathname: string;
}): string | null {
  const isPublic = PUBLIC_PATHS.has(opts.pathname);
  if (!opts.authenticated && !isPublic) return routes.login;
  if (opts.authenticated && opts.pathname === routes.login) return routes.home;
  return null;
}
```

`middleware.ts` reads the session cookie, calls it, and redirects. Middleware is
for the optimistic check only; every Server Action/route handler re-checks auth.

---

## Theme

Tokens are semantic, never raw:

```css
/* ui/tokens/tokens.css */
:root {
  --color-surface-background: #fff;
  --color-text-primary: #111;
  --color-action-primary: #0a7;
  --color-state-error: #c22;
  --radius-sm: 4px;
}
:root[data-theme='dark'], @media (prefers-color-scheme: dark) { /* … */ }
```

Expose through Tailwind (`colors: { surface: 'var(--color-surface-background)' }`)
or CSS modules. Components use `bg-surface`, never `bg-[#fff]`. Typography and
radius scales are tokens too.

---

## Localization

`next-intl`, messages in `src/i18n/messages/<locale>.json`.

```tsx
const t = useTranslations('Articles');   // client
const t = await getTranslations('Articles'); // server
```

Errors go through one bridge:

```ts
// ui/error-message.ts
export const errorMessageKey: Record<AppErrorCode, string> = {
  network: 'Errors.network',
  unauthorized: 'Errors.unauthorized',
  /* … */
  unknown: 'Errors.unknown',
};
// usage: t(errorMessageKey[error.code])
```

RTL locales: set `dir` on `<html>` from the locale and use logical CSS
(`ms-*`, `ps-*`, `text-start`), never `ml-*`/`left-*`.

---

## Error handling — three layers

```
Transport     ApiError / fetch failure   raw HTTP facts; stays in data/
Domain        AppError(code)             produced by repositories
Presentation  CommandState.error         + errorMessageKey → t()
```

## Data flow

**Read:** Server Component → `container.articles.list()` → remote service → HTTP →
raw JSON → `ArticleSchema.parse` in repo → props → Client Component.
Client refetch: `useQuery` → same repo.

**Write:** button → `vm.create.execute(input)` → `repo.create` → invalidate query →
`create.status` drives spinner / error text.
