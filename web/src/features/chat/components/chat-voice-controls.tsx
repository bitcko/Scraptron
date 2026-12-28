import { Mic, Square } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'
import { clock } from '../chat-panel-helpers'
import type { ChatPanelState } from '../use-chat-panel'

/** The composer's microphone and the line beside it: the keys to send, the recording timer, or "working". */
export function ChatVoiceControls({ voice }: { voice: ChatPanelState['voice'] }) {
  const t = useTranslations()
  return (
    <>
      {voice.state === 'recording' ? (
        <Button size="sm" variant="danger" className="h-8 w-8 shrink-0 p-0 max-sm:h-11 max-sm:w-11" onClick={() => void voice.stop()} aria-label={t('Voice.stopRecording')} title={t('Voice.stopRecording')}>
          <Square size={12} fill="currentColor" />
        </Button>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          className="h-8 w-8 shrink-0 p-0 max-sm:h-11 max-sm:w-11"
          onClick={() => void voice.start()}
          disabled={voice.mode.kind === 'none' || voice.state === 'working'}
          loading={voice.state === 'working'}
          aria-label={t('Voice.speak')}
          title={voice.mode.kind === 'none' ? t('Voice.noVoice') : `${t('Voice.speak')}. ${voice.mode.kind === 'worker' ? t('Voice.toWorker', { name: voice.mode.name }) : t('Voice.toBrowser')}`}
        >
          <Mic size={15} />
        </Button>
      )}
      {voice.state === 'idle' ? (
        <p className="hidden min-w-0 flex-1 truncate pl-1.5 text-[12px] text-muted sm:block">
          {t.rich('Chat.keys', { k: (c) => <kbd className="rounded border border-line bg-surface-2 px-1 font-sans text-[11px]">{c}</kbd> })}
        </p>
      ) : (
        <p role="status" className="min-w-0 flex-1 truncate pl-1 text-[12px] text-muted" title={voice.mode.kind === 'worker' ? t('Voice.toWorker', { name: voice.mode.name }) : t('Voice.toBrowser')}>
          {voice.state === 'recording' ? (
            <>
              <span aria-hidden className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-danger align-middle motion-reduce:animate-none" />
              <span className="font-medium text-fg">{t('Voice.recording', { time: clock(voice.seconds) })}</span>{' '}
              {voice.mode.kind === 'worker' ? t('Voice.toWorker', { name: voice.mode.name }) : t('Voice.toBrowser')}
            </>
          ) : (
            t('Voice.working')
          )}
        </p>
      )}
    </>
  )
}
