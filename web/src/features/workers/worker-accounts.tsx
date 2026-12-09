import { useState } from 'react'
import { LogIn, LogOut, Plus, Trash2 } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Worker, WorkerAccount } from '@/domain/models'
import { Badge, Button } from '@/ui/atoms'
import { useConfirm } from '@/ui/organisms/confirm'
import { AccountSignInDialog } from './account-sign-in-dialog'
import { useWorkerAccounts } from './use-accounts'

/** A worker's other tool accounts (beyond each tool's usual login), for its owner: sign in, out, remove. */
export function WorkerAccounts({ worker }: { worker: Worker }) {
  const t = useTranslations('Accounts')
  const tw = useTranslations('Workers')
  const tc = useTranslations('Common')
  const vm = useWorkerAccounts(worker.id)
  const confirm = useConfirm()
  const [open, setOpen] = useState(false)
  const [again, setAgain] = useState<WorkerAccount | undefined>()
  const remove = async (a: WorkerAccount) => {
    const yes = await confirm({ title: t('removeTitle', { label: a.label }), body: t('removeBody'), confirm: t('remove'), cancel: tc('cancel'), danger: true })
    if (yes) await vm.remove.execute(a.id)
  }
  return (
    <section className="mt-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-[13px] font-medium">{t('heading')}</h3>
        <Button
          size="sm"
          aria-label={t('addLabel', { name: worker.name })}
          onClick={() => {
            setAgain(undefined)
            setOpen(true)
          }}
        >
          <Plus size={14} /> {t('add')}
        </Button>
      </div>
      <p className="mt-1 text-[12px] text-muted">{t('defaultHint')}</p>
      {vm.accounts.length > 0 && (
        <ul aria-label={t('listLabel', { name: worker.name })} className="mt-2 divide-y divide-line text-[13px]">
          {vm.accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="text-muted">{tw(`tool.${a.tool}`)}</span>
              <span className="min-w-0 truncate font-medium">{a.email ? `${a.label} · ${a.email}` : a.label}</span>
              {a.status !== 'ready' && <Badge tone={a.status === 'signed_out' ? 'amber' : 'slate'}>{t(`status.${a.status}`)}</Badge>}
              <span className="ml-auto flex gap-1.5">
                {a.status === 'ready' && (
                  <Button size="sm" aria-label={t('signOutLabel', { label: a.label })} onClick={() => vm.signOut.execute(a.id)}>
                    <LogOut size={14} /> {t('signOut')}
                  </Button>
                )}
                {(a.status === 'signed_out' || a.status === 'signing_in') && (
                  <Button
                    size="sm"
                    aria-label={t('againLabel', { label: a.label })}
                    onClick={() => {
                      setAgain(a)
                      setOpen(true)
                    }}
                  >
                    <LogIn size={14} /> {t('again')}
                  </Button>
                )}
                {a.status !== 'removing' && (
                  <Button size="sm" variant="danger" aria-label={t('removeLabel', { label: a.label })} title={t('removeLabel', { label: a.label })} onClick={() => remove(a)}>
                    <Trash2 size={14} />
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <AccountSignInDialog worker={worker} again={again} open={open} onOpenChange={setOpen} />
    </section>
  )
}
