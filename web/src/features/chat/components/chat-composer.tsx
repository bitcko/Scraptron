import { Paperclip, Plus, Send, Square } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'
import type { ChatPanelState } from '../use-chat-panel'
import { PendingFiles } from './attachments'
import { ChatVoiceControls } from './chat-voice-controls'

/** Someone else's chat that can't go on here: say so, and offer a new chat instead of the message box. */
export function ChatReadOnlyNotice({ author, name, onNewChat }: { author: string; name: string; onNewChat: () => void }) {
  const t = useTranslations()
  return (
    <div role="status" className="m-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[13px] text-muted">
      <p className="min-w-0 flex-1">{t('Chat.notYours', { who: author, name })}</p>
      <Button size="sm" variant="primary" onClick={onNewChat}>
        <Plus size={13} /> {t('Chat.newChat')}
      </Button>
    </div>
  )
}

/** The message box: type, paste or drop files, speak, then Send (or Queue while the agent works, or Stop it). */
export function ChatComposer({ panel, pickers, className }: { panel: ChatPanelState; /** Under the box: who, where and on which model. */ pickers?: ReactNode; className?: string }) {
  const t = useTranslations()
  const { vm, name, text, setText, files, submit, focusBox } = panel
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
  return (
    <form className={cn('p-3', className)} onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <div
        className={cn('relative rounded-xl border border-line bg-surface shadow-sm transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/25', dragging && 'border-accent ring-3 ring-accent/25')}
        onDragOver={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          setDragging(false)
          void files.add(Array.from(e.dataTransfer.files))
        }}
      >
        {dragging && (
          <div aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-accent-soft/90 text-[13px] font-medium text-fg">{t('Attach.drop')}</div>
        )}
        <PendingFiles items={files.items} onRemove={files.remove} />
        <textarea
          ref={panel.box}
          rows={1}
          aria-label={t('Chat.message')}
          placeholder={vm.working ? t('Chat.placeholderBusy', { name }) : t('Chat.placeholder', { name })}
          className="block max-h-[200px] min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[14px] leading-relaxed placeholder:text-muted focus:outline-none"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData?.files ?? [])
            if (!pasted.length) return
            e.preventDefault()
            void files.add(pasted)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <div className="flex items-center gap-2 px-2 pb-2">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label={t('Attach.attach')}
            onChange={(e) => {
              const chosen = Array.from(e.target.files ?? [])
              e.target.value = ''
              void files.add(chosen)
            }}
          />
          <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0 max-sm:h-11 max-sm:w-11" onClick={() => picker.current?.click()} aria-label={t('Attach.attach')} title={t('Attach.attachHint')}>
            <Paperclip size={15} />
          </Button>
          <ChatVoiceControls voice={panel.voice} />
          <div className="ml-auto flex items-center gap-2">
            {vm.working && (
              <Button size="sm" variant="danger" className="max-sm:h-11 max-sm:min-w-11" onClick={async () => { await vm.stop.execute(); focusBox() }} disabled={vm.stop.isRunning} aria-label={t('Chat.stop')} title={t('Chat.stop')}>
                <Square size={12} fill="currentColor" /> {!text.trim() && !files.items.length && t('Chat.stop')}
              </Button>
            )}
            {(!vm.working || text.trim() || files.items.length > 0) && (
              <Button size="sm" type="submit" variant="primary" className="max-sm:h-11" disabled={!text.trim() && !files.ids.length} loading={vm.send.isRunning}>
                <Send size={13} /> {vm.working ? t('Chat.queue') : t('Chat.send')}
              </Button>
            )}
          </div>
        </div>
      </div>
      {pickers}
    </form>
  )
}
