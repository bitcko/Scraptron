import { ExternalLink, Square, SquareTerminal } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'
import type { ChatViewModel } from '../use-chat-panel'

/** Is this page open on the machine Scraptron runs on, where an app's `localhost` address leads somewhere? */
const onThisMachine = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

/** What the agent left running for this chat (its app, a watcher): the address to open, and a way to stop it. */
export function ChatApps({ vm }: { vm: ChatViewModel }) {
  const t = useTranslations('Chat')
  return (
    <ul aria-label={t('apps')} className="flex max-h-28 flex-col gap-1 overflow-y-auto border-t border-line px-3 py-2 text-[12.5px]">
      {vm.apps.map((a) => {
        // Only an address of the machine itself is made a link: it comes from the agent's program.
        const local = /^http:\/\/localhost:\d{1,5}$/.test(a.url)
        return (
          <li key={a.id} className="flex items-center gap-2">
            <SquareTerminal size={14} aria-hidden className="shrink-0 text-ok" />
            <code className="min-w-0 truncate" title={a.command}>{a.command}</code>
            {local && a.here && onThisMachine() ? (
              <a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-accent hover:underline">
                {a.url.replace('http://', '')} <ExternalLink size={11} aria-hidden />
              </a>
            ) : (
              a.url && <span className="shrink-0 text-muted" title={t('appElsewhere')}>{a.url.replace('http://', '')}</span>
            )}
            {!vm.readOnly && (
              <Button size="sm" className="ml-auto shrink-0" aria-label={t('stopAppLabel', { command: a.command })} loading={vm.stopApp.isRunning} onClick={() => vm.stopApp.execute(a.id)}>
                <Square size={11} /> {t('stopApp')}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
