#!/usr/bin/env node
// Scaffold a feature's stub files for the Next.js Clean Architecture skill.
// Run from the Next.js project root:
//
//   node scripts/scaffold-feature.mjs Article
//
// Generates domain model, repository contract, remote service, repository
// impl + local stub, view-model hook and screen under src/. Never overwrites.
// Afterwards: register in composition/container.ts, add a route + i18n keys.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const name = process.argv[2];
if (!name) {
  console.error('Usage: node scripts/scaffold-feature.mjs <EntityName>');
  console.error('Example: node scripts/scaffold-feature.mjs Article');
  process.exit(64);
}

const pascal = name
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean)
  .map((w) => w[0].toUpperCase() + w.slice(1))
  .join('');
const kebab = pascal.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const camel = pascal[0].toLowerCase() + pascal.slice(1);
const plural = `${kebab}s`;
const pluralPascal = `${pascal}s`;
const pluralCamel = `${camel}s`;

const files = {
  [`src/domain/models/${kebab}/${kebab}.ts`]: `import { z } from 'zod';

export const ${pascal}Schema = z.object({
  id: z.string(),
  createdAt: z.coerce.date(),
});
export type ${pascal} = Readonly<z.infer<typeof ${pascal}Schema>>;

export const New${pascal}Schema = ${pascal}Schema.omit({ id: true, createdAt: true });
export type New${pascal} = z.infer<typeof New${pascal}Schema>;
`,

  [`src/domain/repositories/${kebab}-repository.ts`]: `import type { Result } from '@/domain/result';
import type { ${pascal}, New${pascal} } from '@/domain/models/${kebab}/${kebab}';

export interface ${pascal}Repository {
  list(): Promise<Result<readonly ${pascal}[]>>;
  create(input: New${pascal}): Promise<Result<${pascal}>>;
}
`,

  [`src/data/services/remote/${kebab}-remote-service.ts`]: `import type { HttpClient } from '@/data/http/http-client';
import type { Result } from '@/domain/result';

export class ${pascal}RemoteService {
  constructor(private readonly http: HttpClient) {}

  list(): Promise<Result<unknown>> {
    return this.http.request('/${plural}');
  }
  create(body: unknown): Promise<Result<unknown>> {
    return this.http.request('/${plural}', { method: 'POST', body: JSON.stringify(body) });
  }
}
`,

  [`src/data/repositories/${kebab}/${kebab}-repository.impl.ts`]: `import { z } from 'zod';
import { AppError } from '@/domain/errors/app-error';
import { err, ok, type Result } from '@/domain/result';
import { ${pascal}Schema, type ${pascal}, type New${pascal} } from '@/domain/models/${kebab}/${kebab}';
import type { ${pascal}Repository } from '@/domain/repositories/${kebab}-repository';
import type { ${pascal}RemoteService } from '@/data/services/remote/${kebab}-remote-service';

export class ${pascal}RepositoryImpl implements ${pascal}Repository {
  constructor(private readonly remote: ${pascal}RemoteService) {}

  async list(): Promise<Result<readonly ${pascal}[]>> {
    const raw = await this.remote.list();
    if (!raw.ok) return raw;
    return parse(z.array(${pascal}Schema), raw.value);
  }

  async create(input: New${pascal}): Promise<Result<${pascal}>> {
    const raw = await this.remote.create(input);
    if (!raw.ok) return raw;
    return parse(${pascal}Schema, raw.value);
  }
}

function parse<T>(schema: z.ZodType<T>, data: unknown): Result<T> {
  const r = schema.safeParse(data);
  return r.success ? ok(r.data) : err(new AppError('parse', r.error.message));
}
`,

  [`src/data/repositories/${kebab}/${kebab}-repository.local.ts`]: `import { ok, type Result } from '@/domain/result';
import type { ${pascal}, New${pascal} } from '@/domain/models/${kebab}/${kebab}';
import type { ${pascal}Repository } from '@/domain/repositories/${kebab}-repository';

export class Local${pascal}Repository implements ${pascal}Repository {
  private items: ${pascal}[] = [{ id: '1', createdAt: new Date(2024, 0, 1) }];

  async list(): Promise<Result<readonly ${pascal}[]>> {
    return ok(this.items);
  }
  async create(input: New${pascal}): Promise<Result<${pascal}>> {
    const item: ${pascal} = { ...input, id: String(this.items.length + 1), createdAt: new Date() };
    this.items = [...this.items, item];
    return ok(item);
  }
}
`,

  [`src/features/${plural}/use-${plural}-view-model.ts`]: `'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '@/domain/result';
import type { ${pascal}, New${pascal} } from '@/domain/models/${kebab}/${kebab}';
import { useRepositories } from '@/composition/providers';
import { useCommand } from '@/features/shared/use-command';

export const ${pluralCamel}Key = ['${plural}'] as const;

export function use${pluralPascal}ViewModel(initial?: readonly ${pascal}[]) {
  const { ${pluralCamel}: repo } = useRepositories();
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: ${pluralCamel}Key,
    queryFn: async () => unwrap(await repo.list()),
    initialData: initial,
  });

  const create = useCommand(async (input: New${pascal}) => {
    unwrap(await repo.create(input));
    await qc.invalidateQueries({ queryKey: ${pluralCamel}Key });
  });

  return { ${pluralCamel}: list.data ?? [], list, create } as const;
}
`,

  [`src/features/${plural}/components/${plural}-screen.tsx`]: `'use client';
import { useTranslations } from 'next-intl';
import type { ${pascal} } from '@/domain/models/${kebab}/${kebab}';
import { AppError } from '@/domain/errors/app-error';
import { errorMessageKey } from '@/ui/error-message';
import { use${pluralPascal}ViewModel } from '../use-${plural}-view-model';

export function ${pluralPascal}Screen({ initial }: { initial?: readonly ${pascal}[] }) {
  const t = useTranslations();
  const vm = use${pluralPascal}ViewModel(initial);

  if (vm.list.isPending) return <p>{t('Common.loading')}</p>;
  if (vm.list.error) {
    const code = vm.list.error instanceof AppError ? vm.list.error.code : 'unknown';
    return <p className="text-state-error">{t(errorMessageKey[code])}</p>;
  }
  if (vm.${pluralCamel}.length === 0) return <p>{t('${pluralPascal}.empty')}</p>;
  return (
    <ul>
      {vm.${pluralCamel}.map((item) => (
        <li key={item.id}>{item.id}</li>
      ))}
    </ul>
  );
}
`,
};

let created = 0;
for (const [path, content] of Object.entries(files)) {
  if (existsSync(path)) {
    console.log(`skip   ${path} (exists)`);
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`create ${path}`);
  created++;
}

console.log(`\n${created} file(s) created. Next:
  1. composition/container.ts: add \`${pluralCamel}: ${pascal}Repository\` (remote + local).
  2. lib/routes.ts: add \`${pluralCamel}: '/${plural}'\`; create app/[locale]/${plural}/page.tsx.
  3. Add "${pluralPascal}" keys to every src/i18n/messages/<locale>.json.
  4. Write a test under src/features/${plural}/__tests__/.`);
