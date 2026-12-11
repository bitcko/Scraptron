import { Clock, Paperclip, Send, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'
import type { ChatViewModel } from '../use-chat-panel'

/** Messages waiting for the agent's turn to end: send them now when it has stopped, or take one back. */
export function ChatQueue({ vm, name, focusBox }: { vm: ChatViewModel; name: string; focusBox: () => void }) {
  const t = useTranslations()
  return (
    <div className="border-t border-line px-3 pt-2" aria-label={t('Chat.queuedTitle')} role="region">
      <div className="mb-1.5 flex items-center gap-2 text-[12px] text-muted">
        <Clock size={13} aria-hidden />
        <span className="flex-1">{vm.working ? t('Chat.queuedWhile', { name, n: vm.queued.length }) : t('Chat.queuedStopped', { n: vm.queued.length })}</span>
        {!vm.working && (
          <Button size="sm" variant="primary" className="h-7 px-2.5 text-[12px]" onClick={async () => { await vm.sendQueued.execute(); focusBox() }} loading={vm.sendQueued.isRunning}>
            <Send size={12} /> {t('Chat.sendQueued')}
          </Button>
        )}
      </div>
      <ul className="flex max-h-32 flex-col gap-1 overflow-y-auto">
        {vm.queued.map((q) => (
          <li key={q.id} className="flex items-start gap-2 rounded-lg border border-dashed border-line bg-surface-2 px-2.5 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1">
              <span className="line-clamp-3 whitespace-pre-wrap">{q.text}</span>
              {q.attachments.length > 0 && (
                <span className="mt-0.5 flex items-center gap-1 text-[12px] text-muted"><Paperclip size={11} aria-hidden /> <span className="truncate">{q.attachments.map((a) => a.name).join(', ')}</span></span>
              )}
            </span>
            <button
              type="button"
              aria-label={t('Chat.removeQueued')}
              title={t('Chat.removeQueued')}
              onClick={() => vm.removeQueued.execute(q.id)}
              className="shrink-0 cursor-pointer rounded p-0.5 text-muted hover:bg-surface hover:text-danger"
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
