import { useQuery } from '@tanstack/react-query'
import { Copy, KeyRound, Plug, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { ACCESS_SCOPES, type AccessToken, type NewAccessToken } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { timeAgo } from '@/ui/format'
import { Badge, Button, Input } from '@/ui/atoms'
import { Card, CardHeader, Field, Select } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'

/** The apps `scraptron connect` sets up, in the order people are likely to use them. */
const APPS = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['gemini', 'Gemini CLI'],
  ['claude-desktop', 'Claude Desktop'],
  ['cursor', 'Cursor'],
  ['vscode', 'VS Code'],
] as const

/**
 * Personal access tokens: your own agent apps use Scraptron as you through them (`scraptron connect`). A new
 * token's secret is shown once; a token can be revoked any time. Below, the command that connects each app.
 */
export function AccessTokensCard() {
  const t = useTranslations('AccessTokens')
  const tc = useTranslations('Common')
  const { people } = useRepositories()
  const confirm = useConfirm()
  const q = useQuery({ queryKey: ['access-tokens'], queryFn: async () => unwrap(await people.accessTokens()) })
  const [made, setMade] = useState<NewAccessToken | null>(null)
  const [copied, setCopied] = useState(false)
  const { register, handleSubmit, reset, formState: { errors } } = useForm<{ name: string; scope: AccessToken['scope'] }>({ mode: 'onTouched', defaultValues: { name: '', scope: 'write' } })
  const make = useAction(async (v: { name: string; scope: AccessToken['scope'] }) => unwrap(await people.makeAccessToken(v.name.trim(), v.scope)))
  const revoke = useAction(async (id: string) => unwrap(await people.revokeAccessToken(id)), () => t('revoked'))
  const tokens = q.data ?? []

  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><KeyRound size={16} className="text-muted" /> {t('title')}</span>} sub={t('sub')} />
      <div className="flex flex-col gap-4 p-4">
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end"
          onSubmit={handleSubmit(async (v) => {
            const r = await make.execute(v)
            if (r !== undefined) {
              setMade(r)
              setCopied(false)
              reset({ name: '', scope: v.scope })
            }
          })}
        >
          <Field label={t('name')} error={errors.name?.message}>
            <Input placeholder={t('namePlaceholder')} aria-invalid={!!errors.name} {...register('name', { validate: (v) => !!v.trim() || t('nameError') })} />
          </Field>
          <Field label={t('scope')}>
            <Select {...register('scope')}>
              {ACCESS_SCOPES.map((s) => <option key={s} value={s}>{t(`scopes.${s}`)}</option>)}
            </Select>
          </Field>
          <Button type="submit" variant="primary" loading={make.isRunning}>{t('make')}</Button>
        </form>

        {made && (
          <div role="status" className="flex flex-col gap-2 rounded-lg border border-accent/40 bg-accent-soft/40 p-3">
            <p className="text-[13px] font-medium">{t('madeTitle', { name: made.name })}</p>
            <p className="text-[12.5px] text-muted">{t('madeHint')}</p>
            <div className="flex gap-2">
              <code aria-label={t('secret')} className="min-w-0 flex-1 truncate rounded-md border border-line bg-surface px-2 py-1.5 font-mono text-[12.5px]">{made.secret}</code>
              <Button onClick={async () => { await navigator.clipboard?.writeText(made.secret); setCopied(true) }}><Copy size={14} /> {copied ? t('copied') : t('copy')}</Button>
              <Button variant="ghost" onClick={() => setMade(null)}>{t('done')}</Button>
            </div>
          </div>
        )}

        {tokens.length === 0 ? (
          <p className="text-[13px] text-muted">{t('none')}</p>
        ) : (
          <ul aria-label={t('list')} className="divide-y divide-line rounded-lg border border-line">
            {tokens.map((tk) => (
              <li key={tk.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                <span className="font-medium">{tk.name}</span>
                <Badge tone={tk.scope === 'write' ? 'amber' : 'slate'}>{t(`scopes.${tk.scope}`)}</Badge>
                <span className="text-muted">{tk.last_used_at ? t('usedAgo', { when: timeAgo(tk.last_used_at) }) : t('neverUsed')}</span>
                <Button size="sm" variant="ghost" className="ml-auto text-danger" aria-label={t('revokeOne', { name: tk.name })}
                  onClick={async () => {
                    if (await confirm({ title: t('revokeTitle', { name: tk.name }), body: t('revokeBody'), confirm: t('revoke'), cancel: tc('cancel'), danger: true })) await revoke.execute(tk.id)
                  }}>
                  <Trash2 size={13} /> {t('revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <section aria-label={t('connectTitle')} className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-[13px] font-semibold"><Plug size={14} className="text-muted" /> {t('connectTitle')}</h3>
          <p className="text-[12.5px] text-muted">{t('connectHint')}</p>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {APPS.map(([id, name]) => (
              <li key={id} className="flex items-center gap-2 text-[12.5px]">
                <span className="w-28 shrink-0 text-muted">{name}</span>
                <code className="min-w-0 truncate rounded bg-surface-2 px-1.5 py-0.5 font-mono">scraptron connect {id}</code>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Card>
  )
}
