// The browser side of voice: recording the microphone as WAV for a worker's speech to text, and the
// browser's own speech service as the fallback. Kept apart so tests can stand in for the hardware.
import { encodeWav, resample, WAV_RATE } from '@/domain/services'

/** A recording in progress. */
export interface Recording {
  /** Ends it: the recording as a 16 kHz mono WAV file, or `null` when no sound came in at all. */
  stop(): Promise<Blob | null>
  /** Ends it and throws it away. */
  cancel(): void
}

type AudioContextClass = typeof AudioContext
const audioContext = (): AudioContextClass | undefined =>
  typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext)

/** This browser can record the microphone as WAV. */
export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !!audioContext()

/** Starts recording the microphone (the browser asks the person first). */
export async function startRecording(): Promise<Recording> {
  // Made and resumed before waiting for the microphone, while the click still counts: Safari (and Chrome after
  // a while) keeps an audio context made later silent, and the recording would come back empty.
  const Ctx = audioContext()!
  const ctx = new Ctx()
  void ctx.resume().catch(() => {})
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  } catch (e) {
    void ctx.close()
    throw e
  }
  const source = ctx.createMediaStreamSource(stream)
  // A script processor needs no separate module file (an audio worklet would); a recording is short.
  const proc = ctx.createScriptProcessor(4096, 1, 1)
  const chunks: Float32Array[] = []
  proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
  source.connect(proc)
  proc.connect(ctx.destination)
  const end = () => {
    proc.onaudioprocess = null
    source.disconnect()
    proc.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    void ctx.close()
  }
  return {
    stop: async () => {
      const rate = ctx.sampleRate
      end()
      const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
      if (!all.length) return null
      let at = 0
      for (const c of chunks) {
        all.set(c, at)
        at += c.length
      }
      return new Blob([encodeWav(resample(all, rate, WAV_RATE), WAV_RATE) as BlobPart], { type: 'audio/wav' })
    },
    cancel: end,
  }
}

/** The parts of the Web Speech API used here (not in TypeScript's DOM types everywhere). */
export interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

/** The browser's own speech service, when it has one (Chrome sends the audio to Google; Safari to Apple). */
export function browserRecognition(): (new () => Recognition) | undefined {
  if (typeof window === 'undefined') return undefined
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}
