import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'
import { inviteLink, useAppNetwork } from './use-people'

/** The invite link, shown once, with a copy button and where it works. */
export function InviteLink({ path, email }: { path: string; email: string }) {
  const t = useTranslations('Invite')
  const net = useAppNetwork().data
  const link = inviteLink(path, net?.enabled ? net.urls : undefined)
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px]">{t('send', { email })}</p>
      <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[12px]">{link}</code>
        <Button
          aria-label={t('copy')}
          onClick={async () => {
            await navigator.clipboard?.writeText(link)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? t('copied') : t('copyShort')}
        </Button>
      </div>
      <p className="text-[12px] text-muted">{net?.enabled ? t('hintNetwork') : t('hintLocal')}</p>
    </div>
  )
}
