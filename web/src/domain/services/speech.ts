// Voice in chats: what of an agent's reply is worth reading aloud, and how a recording is packed.

/** The most that is read aloud of one reply. */
export const SPEAK_LIMIT = 4000

/**
 * An agent's reply (markdown) as words to read aloud: code blocks, images, HTML and link addresses are left
 * out; link text and inline code keep their words; heading, list, quote, table and emphasis marks go.
 * `codeLeftOut` stands where a code block was.
 */
export function speakableText(markdown: string, codeLeftOut = 'Code left out.'): string {
  let t = markdown.replace(/\r\n?/g, '\n')
  // Fenced code (``` or ~~~), closed or still open at the end.
  t = t.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm, `${codeLeftOut}\n`)
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links: their text
  t = t.replace(/<https?:[^>\s]+>/g, '') // bare links in angle brackets
  t = t.replace(/https?:\/\/\S+/g, '') // bare addresses
  t = t.replace(/<\/?[a-zA-Z][^>]*>/g, '') // HTML tags
  t = t.replace(/`([^`]*)`/g, '$1') // inline code: its words
  t = t.replace(/^[ \t]*#{1,6}[ \t]+/gm, '') // headings
  t = t.replace(/^[ \t]*>[ \t]?/gm, '') // quotes
  t = t.replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '') // horizontal rules
  t = t.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '') // list marks and checkboxes
  t = t.replace(/^[ \t]*\|?[ \t:]*-{3,}[-| \t:]*$/gm, '') // table rules
  t = t.replace(/\|/g, ' ') // table cells
  // Emphasis; underscores only around words, so snake_case names keep theirs.
  t = t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|\W)__(.+?)__(?=\W|$)/g, '$1$2').replace(/\*([^*\n]+)\*/g, '$1').replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, '$1$2').replace(/~~(.+?)~~/g, '$1')
  t = t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > SPEAK_LIMIT ? `${t.slice(0, SPEAK_LIMIT).replace(/\s+\S*$/, '')}…` : t
}

/** The rate whisper wants, and what the server takes. */
export const WAV_RATE = 16000
/** A recording stops itself after this long (16 kHz mono 16-bit: about 9.6 MB). */
export const MAX_RECORDING_SECONDS = 300

/** Samples at `from` Hz as samples at `to` Hz (averaging when going down, nearest when going up). */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples
  const ratio = from / to
  const out = new Float32Array(Math.floor(samples.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((i + 1) * ratio)))
    let sum = 0
    for (let j = start; j < end; j++) sum += samples[j]!
    out[i] = sum / (end - start)
  }
  return out
}

/** Mono samples (-1…1) as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const v = new DataView(bytes.buffer)
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  v.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  v.setUint32(16, 16, true) // the format block's size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true) // bytes a second
  v.setUint16(32, 2, true) // bytes a sample
  v.setUint16(34, 16, true) // bits a sample
  text(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => {
    const c = Math.max(-1, Math.min(1, s))
    v.setInt16(44 + i * 2, c < 0 ? c * 0x8000 : c * 0x7fff, true)
  })
  return bytes
}
