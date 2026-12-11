import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Check, Copy, KeyRound, LogOut, Network, Pencil, Plus, Server, Share2, Trash2, TriangleAlert, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { PROVIDERS, type NewWorker, type Worker, type WorkerNetwork } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { Badge, Button, Input, Switch } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { installCommand, isOwnWorker, missingTools } from '@/domain/services'
import { Card, Field, PageHeader } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { useWorkersViewModel } from './use-workers-view-model'
import { ShareDialog, SharedBadge, ShareSummary } from '@/features/people/share-dialog'
import { useMe } from '@/features/auth/use-auth'
import { useCatalog } from '@/features/shared/use-action'
import { WorkerAccounts } from './worker-accounts'
import { PageGuide } from '@/features/shared/page-guide'

/** The machines that run agents: this Mac's worker starts with Scraptron; other machines join with a token. */
export function WorkersScreen() {
  const t = useTranslations()
  const vm = useWorkersViewModel()
  const confirm = useConfirm()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Worker | null>(null)
  const [sharing, setSharing] = useState<Worker | null>(null)
  const me = useMe()
  const { projects } = useCatalog()
  // Without accounts (local mode) you are the admin.
  const admin = !me || me.role === 'admin'

  const remove = async (w: Worker) => {
    const yes = await confirm({ title: t('Workers.removeTitle', { name: w.name }), body: t('Workers.removeBody'), confirm: t('Workers.remove'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.remove.execute(w.id)
  }
  const leave = async (w: Worker) => {
    const yes = await confirm({ title: t('Share.leaveTitle', { name: w.name }), body: t('Share.leaveBody'), confirm: t('Share.leave'), cancel: t('Common.cancel'), danger: true })
    if (yes && me) await vm.leave.execute(w.id, me.id)
  }
  const rotate = async (w: Worker) => {
    const yes = await confirm({ title: t('Workers.rotateTitle', { name: w.name }), body: t('Workers.rotateBody'), confirm: t('Workers.rotate'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.rotate.execute(w.id)
  }

  return (
    <>
      <PageHeader guide={<PageGuide page="workers" />}
        title={t('Workers.title')}
        sub={t('Workers.sub')}
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} /> {t('Workers.add')}
          </Button>
        }
      />
      {admin && <NetworkCard network={vm.network} busy={vm.setNetwork.isRunning} onSet={(on, address) => vm.setNetwork.execute(on, address)} />}
      <QueryState skeleton="cards" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <div className="grid gap-4 lg:grid-cols-2">
          {vm.workers.map((w) => (
            <WorkerCard key={w.id} w={w} onEdit={() => setEditing(w)} onRotate={() => rotate(w)} onRemove={() => remove(w)} onShare={me ? () => setSharing(w) : undefined} onLeave={() => leave(w)} />
          ))}
        </div>
      </QueryState>
      <WorkerFormDialog
        open={adding || !!editing}
        worker={editing ?? undefined}
        busy={vm.add.isRunning || vm.update.isRunning}
        onOpenChange={(o) => {
          if (!o) {
            setAdding(false)
            setEditing(null)
          }
        }}
        onSubmit={(name, max, idle, notify) => (editing ? vm.update.execute(editing.id, { name, max_sessions: max, idle_minutes: idle, notify }) : vm.add.execute({ name, max_sessions: max }))}
      />
      <ShareDialog worker={sharing} projects={projects} onOpenChange={(o) => !o && setSharing(null)} />
      <SecretDialog secret={vm.secret} networkOn={!!vm.network?.enabled} onClose={vm.closeSecret} />
    </>
  )
}

function WorkerCard({ w, onEdit, onRotate, onRemove, onShare, onLeave }: { w: Worker; onEdit: () => void; onRotate: () => void; onRemove: () => void; onShare?: () => void; onLeave: () => void }) {
  const t = useTranslations('Workers')
  const ts = useTranslations('Share')
  const mine = w.mine !== false
  // An admin manages everyone's machines, but only a machine's owner shares it.
  const own = isOwnWorker(w)
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Server size={20} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{w.name}</h2>
          <p className="text-[12px] text-muted">
            {w.os || t('neverConnected')}
            {w.version ? ` · ${t('version', { v: w.version })}` : ''}
            {w.last_seen ? ` · ${t('seen', { when: timeAgo(w.last_seen) })}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          <SharedBadge worker={w} />
          {w.is_local && mine && <Badge tone="violet">{t('local')}</Badge>}
          {w.update && (
            <span title={t(w.update === 'updating' ? 'updatingHint' : 'updateReadyHint')}>
              <Badge tone={w.update === 'updating' ? 'amber' : 'blue'}>{t(w.update === 'updating' ? 'updating' : 'updateReady')}</Badge>
            </span>
          )}
          <Badge tone={w.online ? 'green' : 'slate'}>{w.online ? t('online') : t('offline')}</Badge>
        </div>
      </div>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line text-[13px]">
        {[...PROVIDERS, 'git' as const].map((tool) => {
          const v = w.tools[tool]
          return (
            <li key={tool} className="flex items-center gap-2 px-3 py-2">
              {v ? <Check size={15} className="text-ok" /> : <X size={15} className="text-muted" />}
              <span className="font-medium">{t(`tool.${tool}`)}</span>
              <span className="ml-auto truncate text-muted">{v ?? (w.os ? t(`missing.${tool}`) : '—')}</span>
            </li>
          )
        })}
      </ul>
      <p className="mt-2 text-[12px] text-muted">
        <span className="font-medium text-fg">{t('localModels')}:</span>{' '}
        {w.tools.local?.length ? w.tools.local.map((m) => `${m.name} (${m.provider === 'lmstudio' ? 'LM Studio' : 'Ollama'})`).join(', ') : t('noLocal')}
      </p>
      <p className="mt-1 text-[12px] text-muted">
        <span className="font-medium text-fg">{t('speech')}:</span>{' '}
        {w.tools.speech ? (w.tools.speech.model ? `${w.tools.speech.engine} (${w.tools.speech.model})` : w.tools.speech.engine) : t('noSpeech')}
      </p>
      {mine && <MissingTools worker={w} />}
      {own && <WorkerAccounts worker={w} />}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-[12px] text-muted">
          {t('load', { n: w.running, max: w.max_sessions })}
          {w.share && <span className="block"><ShareSummary share={w.share} /></span>}
        </p>
        {!mine && (
          <Button onClick={onLeave} aria-label={ts('leaveLabel', { name: w.name })}>
            <LogOut size={14} /> {ts('leave')}
          </Button>
        )}
        {own && onShare && (
          <Button onClick={onShare} aria-label={ts('shareLabel', { name: w.name })}>
            <Share2 size={14} /> {ts('share')}
          </Button>
        )}
        {mine && (
          <Button onClick={onEdit} aria-label={t('editLabel', { name: w.name })}>
            <Pencil size={14} /> {t('edit')}
          </Button>
        )}
        {mine && !w.is_local && (
          <>
            <Button onClick={onRotate} aria-label={t('rotateLabel', { name: w.name })}>
              <KeyRound size={14} /> {t('rotate')}
            </Button>
            <Button variant="danger" onClick={onRemove} aria-label={t('removeLabel', { name: w.name })}>
              <Trash2 size={14} />
            </Button>
          </>
        )}
      </div>
    </Card>
  )
}

function NetworkCard({ network, busy, onSet }: { network: WorkerNetwork | null; busy: boolean; onSet: (on: boolean, address?: string) => void }) {
  const t = useTranslations('Workers')
  const [address, setAddress] = useState('')
  // Show the saved address whenever it changes.
  const [shown, setShown] = useState<string | null>(null)
  if (network && network.address !== shown) {
    setShown(network.address)
    setAddress(network.address)
  }
  if (!network) return null
  if (network.hosted)
    return (
      <Card className="mb-4 flex items-start gap-3 p-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Network size={20} /></span>
        <div>
          <h2 className="font-semibold">{t('hostedTitle')}</h2>
          <p className="text-[13px] text-muted">{t('hostedBody', { url: network.address })}</p>
        </div>
      </Card>
    )
  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Network size={20} /></span>
        <div className="min-w-60 flex-1">
          <h2 className="font-semibold">{t('networkTitle')}</h2>
          <p className="text-[13px] text-muted">{network.enabled ? t('networkOnBody') : t('networkOffBody')}</p>
        </div>
        <Badge tone={network.enabled ? 'green' : 'slate'}>{network.enabled ? t('listening') : t('off')}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label={t('address')} hint={t('addressHint')} className="w-64">
          <Input value={address} disabled={network.enabled} onChange={(e) => setAddress(e.target.value)} className="font-mono" />
        </Field>
        <Button variant={network.enabled ? 'secondary' : 'primary'} disabled={busy} onClick={() => onSet(!network.enabled, network.enabled ? undefined : address.trim())}>
          {network.enabled ? t('turnOff') : t('turnOn')}
        </Button>
      </div>
      {network.enabled && network.urls.length > 0 && (
        <p className="mt-3 text-[13px]">
          {t('reachAt')}{' '}
          {network.urls.map((u) => (
            <code key={u} className="mr-2 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[12px]">{u}</code>
          ))}
        </p>
      )}
      <p className="mt-3 flex items-start gap-2 text-[12px] text-muted">
        <TriangleAlert size={14} className="mt-0.5 shrink-0 text-warn" /> {t('networkWarning')}
      </p>
    </Card>
  )
}

function WorkerFormDialog({ open, worker, busy, onOpenChange, onSubmit }: {
  open: boolean
  worker?: Worker
  busy: boolean
  onOpenChange: (o: boolean) => void
  onSubmit: (name: string, max: number, idle: number, notify: boolean) => Promise<unknown>
}) {
  const t = useTranslations()
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm<{ name: string; max: number; idle: number; notify: boolean }>({ mode: 'onTouched', defaultValues: { name: '', max: 4, idle: 30, notify: true } })
  const notify = useWatch({ control, name: 'notify' })
  useEffect(() => {
    if (open) reset({ name: worker?.name ?? '', max: worker?.max_sessions ?? 4, idle: worker?.idle_minutes ?? 30, notify: worker?.notify ?? true })
  }, [open, worker?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = handleSubmit(async (v) => {
    if ((await onSubmit(v.name.trim(), v.max, v.idle, v.notify)) !== undefined) onOpenChange(false)
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={worker ? t('Workers.editTitle', { name: worker.name }) : t('Workers.addTitle')} description={worker ? undefined : t('Workers.addBody')} closeLabel={t('Common.close')}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('Workers.name')} error={errors.name?.message}>
          <Input autoFocus placeholder={t('Workers.namePlaceholder')} aria-invalid={!!errors.name} {...register('name', { validate: (v) => !!v.trim() || t('Workers.nameRequired') })} />
        </Field>
        <Field label={t('Workers.capacityLabel')} hint={t('Workers.capacityHint')} error={errors.max?.message}>
          <Input type="number" min={1} max={64} aria-invalid={!!errors.max} className="w-28"
            {...register('max', { valueAsNumber: true, validate: (n) => (Number.isInteger(n) && n >= 1 && n <= 64) || t('Workers.capacityError') })} />
        </Field>
        {worker && (
          <Field label={t('Workers.idleLabel')} hint={t('Workers.idleHint')} error={errors.idle?.message}>
            <Input type="number" min={0} max={1440} aria-invalid={!!errors.idle} className="w-28"
              {...register('idle', { valueAsNumber: true, validate: (n) => (Number.isInteger(n) && n >= 0 && n <= 1440) || t('Workers.idleError') })} />
          </Field>
        )}
        {worker && (
          <div className="flex items-start gap-3 rounded-lg border border-line p-3">
            <Switch checked={notify} onChange={(on) => setValue('notify', on)} label={t('Workers.notifyLabel')} />
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium">{t('Workers.notifyLabel')}</p>
              <p className="text-[12px] text-muted">{t('Workers.notifyHint')}</p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {worker ? t('Common.save') : t('Workers.add')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

/** What the owner still has to install on a worker, with the command for its system, so it can run agents. */
function MissingTools({ worker }: { worker: Worker }) {
  const t = useTranslations('Workers')
  const missing = missingTools(worker)
  if (missing.length === 0) return null
  // No agent tool at all: the machine can't run agents yet.
  const agentTool = PROVIDERS.every((p) => missing.includes(p))
  return (
    <section aria-label={t('setup.label', { name: worker.name })} className="mt-3 flex flex-col gap-2 rounded-lg border border-line p-3">
      <p className="flex items-start gap-2 text-[13px] font-medium">
        <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" />
        {agentTool || missing.includes('git') ? t('setup.needed') : t('setup.optional')}
      </p>
      {missing.map((tool) => (
        <div key={tool} className="flex flex-col gap-1">
          <p className="text-[12px] text-muted">{t(tool === 'git' && worker.os === 'linux' ? 'setup.gitLinux' : `setup.${tool}`)}</p>
          <CopyLine text={installCommand(tool, worker.os)} label={t('setup.copy', { tool: t(`tool.${tool}`) })} />
        </div>
      ))}
      <p className="text-[12px] text-muted">{t('setup.after')}</p>
    </section>
  )
}

function CopyLine({ text, label }: { text: string; label: string }) {
  const t = useTranslations('Workers')
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-2">
      <code className="min-w-0 flex-1 break-all font-mono text-[12px]">{text}</code>
      <Button
        aria-label={label}
        onClick={async () => {
          await navigator.clipboard?.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? t('copied') : t('copy')}
      </Button>
    </div>
  )
}

type Os = 'unix' | 'windows'

/** Whether the server has a Windows build (Windows tab) or a Linux one (the other tab: this Mac's own build
 *  always covers Macs), by the names `make worker-binaries` gives them (Linux-x86_64, …). */
function hasBuild(platforms: string[], os: Os) {
  return platforms.some((p) => p.startsWith(os === 'windows' ? 'Windows-' : 'Linux-'))
}

/** "macOS (Apple silicon)", "Linux (x86_64)", "Windows (ARM)": how a build's platform reads to a person. */
function platformName(p: string) {
  const [os, arch = ''] = p.split('-')
  const system = { Darwin: 'macOS', Linux: 'Linux', Windows: 'Windows' }[os] ?? os
  const chip = arch === 'arm64' || arch === 'aarch64' ? (os === 'Darwin' ? 'Apple silicon' : 'ARM') : arch === 'x86_64' ? (os === 'Darwin' ? 'Intel' : 'x86_64') : arch
  return chip ? `${system} (${chip})` : system
}

function SecretDialog({ secret, networkOn, onClose }: { secret: NewWorker | null; networkOn: boolean; onClose: () => void }) {
  const t = useTranslations()
  const [os, setOs] = useState<Os>('unix')
  if (!secret) return null
  const lines = os === 'windows' ? secret.install_windows : secret.install
  const systems: { id: Os; label: string }[] = [
    { id: 'unix', label: t('Workers.osUnix') },
    { id: 'windows', label: t('Workers.osWindows') },
  ]
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Workers.secretTitle', { name: secret.worker.name })} description={t('Workers.secretBody')} closeLabel={t('Common.close')} wide>
      <div className="flex flex-col gap-4">
        {secret.install.length > 0 ? (
          <div className="flex flex-col gap-2">
            <div role="tablist" aria-label={t('Workers.osLabel')} className="flex w-fit gap-1 rounded-lg border border-line bg-surface-2 p-1">
              {systems.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={os === s.id}
                  onClick={() => setOs(s.id)}
                  className="cursor-pointer rounded-md px-3 py-1 text-[13px] text-muted hover:text-fg aria-selected:bg-surface aria-selected:text-fg aria-selected:shadow-sm"
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="text-[13px] font-medium">{os === 'windows' ? t('Workers.installStepWindows') : t('Workers.installStep')}</p>
            {lines.map((line, i) => (
              <CopyLine key={line} text={line} label={t('Workers.copyInstall', { n: i + 1 })} />
            ))}
            {secret.platforms.length > 0 && !hasBuild(secret.platforms, os) && (
              <p className="flex items-start gap-2 rounded-lg border border-line p-3 text-[13px]">
                <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" /> {t('Workers.noBuild', { system: os === 'windows' ? 'Windows' : 'Linux' })}
              </p>
            )}
            <p className="text-[12px] text-muted">{os === 'windows' ? t('Workers.installHintWindows') : t('Workers.installHint')}</p>
            {secret.platforms.length > 0 && <p className="text-[12px] text-muted">{t('Workers.builds', { list: secret.platforms.map(platformName).join(', ') })}</p>}
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-lg border border-line p-3 text-[13px]">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" /> {networkOn ? t('Workers.noAddress') : t('Workers.networkFirst')}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">{t('Workers.tokenLabel')}</p>
          <CopyLine text={secret.token} label={t('Workers.copyToken')} />
        </div>
      </div>
      <DialogFooter>
        <Button variant="primary" onClick={onClose}>{t('Workers.done')}</Button>
      </DialogFooter>
    </Dialog>
  )
}
