import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'use-intl'
import type { SessionMessage } from '@/domain/models'
import { speakableText } from '@/domain/services'

const key = (sessionId: string) => `scraptron.readAloud.${sessionId}`
const synth = () => (typeof window !== 'undefined' ? window.speechSynthesis : undefined)

/**
 * "Read replies aloud" for one chat: while on, each new reply of the agent is spoken by the browser (text
 * only). Remembered per chat in this browser. Replies already there when it is turned on aren't read.
 */
export function useReadAloud(sessionId: string | undefined, messages: readonly SessionMessage[] | undefined) {
  const t = useTranslations('Voice')
  const supported = !!synth() && typeof SpeechSynthesisUtterance !== 'undefined'
  const [on, setOn] = useState(false)
  // Read this chat's choice when the chat changes (`null`: not read yet).
  const [readFor, setReadFor] = useState<string | undefined | null>(null)
  if (readFor !== sessionId) {
    setReadFor(sessionId)
    setOn(!!sessionId && supported && localStorage.getItem(key(sessionId)) === '1')
  }

  // The newest message already known: only what comes after it is read.
  const seen = useRef<{ session?: string; id: number }>({ id: -1 })
  const last = messages?.length ? messages[messages.length - 1]!.id : -1
  useEffect(() => {
    if (seen.current.session !== sessionId || !on) {
      seen.current = { session: sessionId, id: last }
      return
    }
    const fresh = (messages ?? []).filter((m) => m.id > seen.current.id && m.role === 'assistant')
    seen.current.id = Math.max(seen.current.id, last)
    for (const m of fresh) {
      const words = speakableText(m.text, t('codeLeftOut'))
      if (words) synth()?.speak(new SpeechSynthesisUtterance(words))
    }
  }, [sessionId, on, last, messages, t])

  // Turned off, or another chat: stop talking.
  useEffect(() => {
    if (!on) synth()?.cancel()
  }, [on])
  useEffect(() => () => synth()?.cancel(), [sessionId])

  const toggle = () => {
    if (!sessionId) return
    const next = !on
    localStorage.setItem(key(sessionId), next ? '1' : '0')
    setOn(next)
  }
  return { supported, on, toggle }
}
