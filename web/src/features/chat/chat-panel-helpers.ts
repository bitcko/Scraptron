import type { SessionMessage } from '@/domain/models'

/** Small shared pieces of the chat window: who a message is from, how big the window is, and status dots. */

/** Who a message belongs to, so a run of messages from one side gets one name line. */
export type Side = 'me' | 'agent' | 'other'
export const sideOf = (m: SessionMessage): Side => (m.role === 'user' ? 'me' : m.role === 'agent' || m.role === 'meta' ? 'other' : 'agent')

/** How big the chat window is: as its page lays it out, folded down to its top bar, or over the whole screen. */
export type ChatSize = 'normal' | 'min' | 'max'

/** The dot's colour for each session status. */
export const STATUS_DOT: Record<string, string> = { starting: 'bg-warn', running: 'bg-ok scraptron-live', idle: 'bg-ok', stopped: 'bg-muted', failed: 'bg-danger' }

/** Seconds as minutes:seconds, for the recording timer. */
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
