# Adding a Feature — Full Walkthrough (Next.js)

Entity example: `Article`. Replace `Article`/`article`/`articles` with your names.
`node scripts/scaffold-feature.mjs Article` generates steps 1–8 as stubs.

---

### 1 — Domain entity

`src/domain/models/article/article.ts`

```ts
import { z } from 'zod';

export const ArticleSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  createdAt: z.coerce.date(),
});
export type Article = Readonly<z.infer<typeof ArticleSchema>>;

export const NewArticleSchema = ArticleSchema.pick({ title: true });
export type NewArticle = z.infer<typeof NewArticleSchema>;
```

### 2 — Repository contract

`src/domain/repositories/article-repository.ts`

```ts
import type { Result } from '@/domain/result';
import type { Article, NewArticle } from '@/domain/models/article/article';

export interface ArticleRepository {
  list(): Promise<Result<readonly Article[]>>;
  create(input: NewArticle): Promise<Result<Article>>;
}
```

### 3 — Remote service

`src/data/services/remote/article-remote-service.ts`

```ts
import type { HttpClient } from '@/data/http/http-client';
import type { Result } from '@/domain/result';

export class ArticleRemoteService {
  constructor(private readonly http: HttpClient) {}

  list(): Promise<Result<unknown>> {
    return this.http.request('/articles');
  }
  create(body: unknown): Promise<Result<unknown>> {
    return this.http.request('/articles', { method: 'POST', body: JSON.stringify(body) });
  }
}
```

Returns raw JSON only — never domain models.

### 4 — Repository implementation

`src/data/repositories/article/article-repository.impl.ts`

```ts
import { z } from 'zod';
import { AppError } from '@/domain/errors/app-error';
import { err, ok, type Result } from '@/domain/result';
import { ArticleSchema, type Article, type NewArticle } from '@/domain/models/article/article';
import type { ArticleRepository } from '@/domain/repositories/article-repository';
import type { ArticleRemoteService } from '@/data/services/remote/article-remote-service';

export class ArticleRepositoryImpl implements ArticleRepository {
  constructor(private readonly remote: ArticleRemoteService) {}

  async list(): Promise<Result<readonly Article[]>> {
    const raw = await this.remote.list();
    if (!raw.ok) return raw;
    return parse(z.array(ArticleSchema), raw.value);
  }

  async create(input: NewArticle): Promise<Result<Article>> {
    const raw = await this.remote.create(input);
    if (!raw.ok) return raw;
    return parse(ArticleSchema, raw.value);
  }
}

function parse<T>(schema: z.ZodType<T>, data: unknown): Result<T> {
  const r = schema.safeParse(data);
  return r.success ? ok(r.data) : err(new AppError('parse', r.error.message));
}
```

Move `parse` to `data/parse.ts` once a second repository needs it. Never throw;
never let transport errors escape.

### 5 — Local stub

`src/data/repositories/article/article-repository.local.ts`

```ts
import { ok, type Result } from '@/domain/result';
import type { Article, NewArticle } from '@/domain/models/article/article';
import type { ArticleRepository } from '@/domain/repositories/article-repository';

export class LocalArticleRepository implements ArticleRepository {
  private items: Article[] = [{ id: '1', title: 'Sample', createdAt: new Date(2024, 0, 1) }];

  async list(): Promise<Result<readonly Article[]>> { return ok(this.items); }
  async create(input: NewArticle): Promise<Result<Article>> {
    const a = { id: String(this.items.length + 1), title: input.title, createdAt: new Date() };
    this.items = [...this.items, a];
    return ok(a);
  }
}
```

### 6 — Register in the container

`src/composition/container.ts`

```ts
export interface Container {
  articles: ArticleRepository;   // ← add
}
// remote branch
articles: new ArticleRepositoryImpl(new ArticleRemoteService(http)),
// local branch
articles: new LocalArticleRepository(),
```

### 7 — View-model

`src/features/articles/use-articles-view-model.ts`

```ts
'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '@/domain/result';
import type { Article, NewArticle } from '@/domain/models/article/article';
import { useRepositories } from '@/composition/providers';
import { useCommand } from '@/features/shared/use-command';

export const articlesKey = ['articles'] as const;

export function useArticlesViewModel(initial?: readonly Article[]) {
  const { articles: repo } = useRepositories();
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: articlesKey,
    queryFn: async () => unwrap(await repo.list()),
    initialData: initial,
  });

  const create = useCommand(async (input: NewArticle) => {
    unwrap(await repo.create(input));
    await qc.invalidateQueries({ queryKey: articlesKey });
  });

  return { articles: list.data ?? [], list, create } as const;
}
```

No `fetch`, no `data/` imports, no `router.push`.

### 8 — Screen

`src/features/articles/components/articles-screen.tsx`

```tsx
'use client';
import { useTranslations } from 'next-intl';
import type { Article } from '@/domain/models/article/article';
import { AppError } from '@/domain/errors/app-error';
import { errorMessageKey } from '@/ui/error-message';
import { Spinner } from '@/ui/atoms/spinner';
import { useArticlesViewModel } from '../use-articles-view-model';

export function ArticlesScreen({ initial }: { initial?: readonly Article[] }) {
  const t = useTranslations();
  const vm = useArticlesViewModel(initial);

  if (vm.list.isPending) return <Spinner />;
  if (vm.list.error) {
    const code = vm.list.error instanceof AppError ? vm.list.error.code : 'unknown';
    return <p className="text-state-error">{t(errorMessageKey[code])}</p>;
  }
  if (vm.articles.length === 0) return <p>{t('Articles.empty')}</p>;
  return (
    <ul className="bg-surface text-primary">
      {vm.articles.map((a) => <li key={a.id}>{a.title}</li>)}
    </ul>
  );
}
```

### 9 — Route

`src/lib/routes.ts`: `articles: '/articles',`

`src/app/[locale]/articles/page.tsx`

```tsx
import { getServerContainer } from '@/composition/server';
import { ArticlesScreen } from '@/features/articles/components/articles-screen';
import { ErrorState } from '@/ui/organisms/error-state';

export default async function ArticlesPage() {
  const { articles } = getServerContainer();
  const r = await articles.list();
  if (!r.ok) return <ErrorState code={r.error.code} />;
  return <ArticlesScreen initial={r.value} />;
}
```

Public or authenticated? Update `PUBLIC_PATHS` in the guard accordingly.

### 10 — Translations

Every `src/i18n/messages/<locale>.json`:

```json
"Articles": { "title": "Articles", "empty": "No articles found" }
```

### 11 — Test

`src/features/articles/__tests__/articles-screen.test.tsx`

```tsx
import { screen } from '@testing-library/react';
import { renderApp } from '@/../test/helpers/render-app';
import { LocalArticleRepository } from '@/data/repositories/article/article-repository.local';
import { ArticlesScreen } from '../components/articles-screen';

it('lists articles', async () => {
  renderApp(<ArticlesScreen />, { container: { articles: new LocalArticleRepository() } });
  expect(await screen.findByText('Sample')).toBeInTheDocument();
});

it('shows localized error', async () => {
  const failing = { list: async () => err(new AppError('network')), create: async () => err(new AppError('network')) };
  renderApp(<ArticlesScreen />, { container: { articles: failing } });
  expect(await screen.findByText(/network/i)).toBeInTheDocument();
});
```

`renderApp` wraps `AppProviders` (fresh `QueryClient` with `retry: false`),
`NextIntlClientProvider` and the supplied container.

---

### Final check

```bash
pnpm typecheck && pnpm lint && pnpm test
```

Also grep for violations: `grep -rn "from '@/data" src/features src/ui src/app` should
only match `*.local.ts` in tests, never `impl`/`services`.
