import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { MAX_RECORDING_SECONDS } from '@/domain/services'
import { errorMessage } from '@/ui/error-message'
import { browserRecognition, canRecord, startRecording, type Recognition, type Recording } from './recorder'

/** Where speech becomes text: one of your machines, the browser's own service, or nowhere. */
export type VoiceMode = { kind: 'worker'; name: string } | { kind: 'browser' } | { kind: 'none' }
export type VoiceState = 'idle' | 'recording' | 'working'

/**
 * Speaking into a chat: records, turns it into text (on one of your machines when one can, else in the
 * browser), and hands the words to `onText` for the message box. Nothing is sent on its own.
 */
export function useVoice(sessionId: string | undefined, onText: (text: string) => void) {
  const { sessions } = useRepositories()
  const t = useTranslations()
  const info = useQuery({ queryKey: ['speech', sessionId ?? null], queryFn: async () => unwrap(await sessions.speech(sessionId)), retry: false, staleTime: 60_000 })
  const worker = info.data?.worker
  const Browser = browserRecognition()
  const mode: VoiceMode = worker && canRecord() ? { kind: 'worker', name: worker.name } : Browser ? { kind: 'browser' } : { kind: 'none' }

  const [state, setState] = useState<VoiceState>('idle')
  const [seconds, setSeconds] = useState(0)
  const recording = useRef<Recording | null>(null)
  const recognition = useRef<Recognition | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const text = useRef(onText)
  useEffect(() => {
    text.current = onText
  })
  const fail = useCallback((e: unknown) => toast.error(errorMessage(e, t)), [t])

  const clear = () => {
    clearInterval(timer.current)
    timer.current = undefined
    setSeconds(0)
  }

  const stop = useCallback(async () => {
    clear()
    if (recognition.current) {
      recognition.current.stop() // its `onend` hands over the words
      return
    }
    const r = recording.current
    recording.current = null
    if (!r) return
    setState('working')
    try {
      const audio = await r.stop()
      if (!audio) {
        toast.message(t('Voice.nothingHeard'))
        return
      }
      const said = unwrap(await sessions.transcribe(audio, sessionId))
      if (said.text.trim()) text.current(said.text.trim())
      else toast.message(t('Voice.nothingHeard'))
    } catch (e) {
      fail(e)
    } finally {
      setState('idle')
    }
  }, [sessions, sessionId, t, fail])

  const start = useCallback(async () => {
    if (state !== 'idle' || mode.kind === 'none') return
    if (mode.kind === 'browser' && Browser) {
      const rec = new Browser()
      rec.lang = navigator.language || 'en-US'
      rec.continuous = true
      rec.interimResults = false
      let words = ''
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i]!.isFinal) words += `${e.results[i]![0].transcript} `
      }
      rec.onerror = (e) => {
        if (e.error !== 'aborted' && e.error !== 'no-speech') toast.error(e.error === 'not-allowed' ? t('Voice.noMic') : t('Voice.browserFailed', { error: e.error }))
      }
      rec.onend = () => {
        recognition.current = null
        clear()
        setState('idle')
        if (words.trim()) text.current(words.trim())
      }
      recognition.current = rec
      rec.start()
    } else {
      try {
        recording.current = await startRecording()
      } catch {
        toast.error(t('Voice.noMic'))
        return
      }
    }
    setState('recording')
    const began = Date.now()
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000)
      setSeconds(s)
      if (s >= MAX_RECORDING_SECONDS) void stop()
    }, 250)
  }, [state, mode.kind, Browser, t, stop])

  // Leaving the chat ends a recording without using it.
  useEffect(
    () => () => {
      clearInterval(timer.current)
      recording.current?.cancel()
      recognition.current?.abort()
    },
    [],
  )

  return { mode, state, seconds, start, stop, ready: !info.isPending }
}
