import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Worker } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { Button } from '@/ui/atoms'
import { PageHeader } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'
import { useWorkersViewModel } from './use-workers-view-model'
import { ShareDialog } from '@/features/people/share-dialog'
import { useMe } from '@/features/auth/use-auth'
import { useCatalog } from '@/features/shared/use-action'
import { PageGuide } from '@/features/shared/page-guide'
import { NetworkCard } from './network-card'
import { SecretDialog } from './secret-dialog'
import { WorkerCard } from './worker-card'
import { WorkerFormDialog } from './worker-form-dialog'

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
        onSubmit={(v) => {
          if (!editing) return vm.add.execute({ name: v.name, max_sessions: v.max })
          // Only what changed: turning these on is the owner's, and the server refuses it from an admin.
          const allow_machine = v.machine !== editing.allow_machine ? v.machine : undefined
          const allow_simulator_apps = v.simulators !== editing.allow_simulator_apps ? v.simulators : undefined
          return vm.update.execute(editing.id, { name: v.name, max_sessions: v.max, idle_minutes: v.idle, notify: v.notify, allow_machine, allow_simulator_apps })
        }}
      />
      <ShareDialog worker={sharing} projects={projects} onOpenChange={(o) => !o && setSharing(null)} />
      <SecretDialog secret={vm.secret} networkOn={!!vm.network?.enabled} onClose={vm.closeSecret} />
    </>
  )
}
