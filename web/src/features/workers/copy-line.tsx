import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'

/** A command or token in a box, with a button that copies it. */
export function CopyLine({ text, label }: { text: string; label: string }) {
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
