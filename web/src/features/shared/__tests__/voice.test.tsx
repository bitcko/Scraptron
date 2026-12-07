import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { encodeWav, resample, speakableText } from '@/domain/services'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { createContainer } from '@/composition/container'
import type { Recognition } from '@/features/chat/voice/recorder'
import { renderApp } from '@/test/render-app'

// The microphone and the browser's speech service, stood in for.
const hw = vi.hoisted(() => ({ canRecord: true, recognition: undefined as undefined | (new () => unknown), recorded: 0, silent: false }))
vi.mock('@/features/chat/voice/recorder', () => ({
  canRecord: () => hw.canRecord,
  startRecording: async () => ({
    stop: async () => {
      hw.recorded++
      if (hw.silent) return null
      return new Blob([new Uint8Array(64)], { type: 'audio/wav' })
    },
    cancel: () => {},
  }),
  browserRecognition: () => hw.recognition,
}))

/** A browser speech service that hears `words` once started, and ends when stopped. */
function fakeRecognition(words: string) {
  return class implements Recognition {
    lang = ''
    continuous = false
    interimResults = false
    onresult: Recognition['onresult'] = null
    onerror: Recognition['onerror'] = null
    onend: Recognition['onend'] = null
    start() {
      setTimeout(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: words } }] }), 0)
    }
    stop() {
      setTimeout(() => this.onend?.(), 0)
    }
    abort() {}
  }
}

async function setup() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, project: p.value as Project, agent: a.value as Agent }
}

beforeEach(() => {
  hw.canRecord = true
  hw.recognition = undefined
  hw.recorded = 0
  hw.silent = false
})

describe('Speakable text', () => {
  it('reads the words of a reply, not its code or addresses', () => {
    const md = [
      '## Done',
      'I fixed **the login** in `auth.rs` and _tidied_ user_name handling.',
      '',
      '```rust',
      'fn main() {}',
      '```',
      '- [x] Tests pass',
      '- See [the docs](https://example.com/docs) or https://example.com/raw',
      '> Quoted note',
      '![screenshot](https://example.com/s.png)',
      '| a | b |',
      '|---|---|',
      '---',
    ].join('\n')
    expect(speakableText(md)).toBe('Done\nI fixed the login in auth.rs and tidied user_name handling.\n\nCode left out.\n\nTests pass\nSee the docs or\nQuoted note\n\na b')
    expect(speakableText('```js\nconsole.log(1)')).toBe('Code left out.')
    expect(speakableText('word '.repeat(1000)).length).toBeLessThanOrEqual(4001)
  })
})

describe('WAV recording', () => {
  it('packs 16 kHz mono 16-bit samples with a proper header', () => {
    const down = resample(new Float32Array(48000).fill(0.5), 48000, 16000)
    expect(down.length).toBe(16000)
    expect(down[100]).toBeCloseTo(0.5)
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 16000)
    const text = (a: number, b: number) => String.fromCharCode(...wav.slice(a, b))
    const v = new DataView(wav.buffer)
    expect([text(0, 4), text(8, 12), text(12, 16), text(36, 40)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, 16000, 16, 8])
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)]).toEqual([0, 32767, -32768, 32767])
  })
})

describe('Voice in a chat', () => {
  it('turns speech into text on your machine and leaves it in the box to edit', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    db.speechWorker = { id: 'w1', name: 'This Mac' }
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const sessions = r.container.sessions as LocalSessionRepository
    const box = await screen.findByRole('textbox', { name: 'Message' })
    await user.type(box, 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    await user.type(box, 'Next:')

    await user.click(await screen.findByRole('button', { name: 'Speak instead of typing' }))
    const status = await screen.findByText(/Recording 0:0\d/)
    expect(status.closest('[role=status]')).toHaveTextContent('Your voice goes to This Mac, which turns it into text.')
    await user.click(screen.getByRole('button', { name: 'Stop recording and write it down' }))
    await waitFor(() => expect(box).toHaveValue('Next: Fix the login page.'))
    expect(hw.recorded).toBe(1)
    // Nothing was sent: the words wait for you.
    expect(sessions.sessions[0]!.messages.map((m) => m.text)).toEqual(['Build the login API', 'Hi, I am Sara.'])
  })

  it("uses the browser's speech service when no machine of yours can, and says so", async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    hw.recognition = fakeRecognition('Add a dark theme')
    renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const mic = await screen.findByRole('button', { name: 'Speak instead of typing' })
    await waitFor(() => expect(mic).toHaveAttribute('title', expect.stringContaining("Your browser's speech service")))
    await user.click(mic)
    expect(await screen.findByRole('status')).toHaveTextContent("Your browser's speech service turns your voice into text")
    await user.click(screen.getByRole('button', { name: 'Stop recording and write it down' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Add a dark theme'))
    expect(hw.recorded).toBe(0)
  })

  it('says nothing was heard, without asking a machine, when no sound came in', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    db.speechWorker = { id: 'w1', name: 'This Mac' }
    hw.silent = true
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const sessions = r.container.sessions as LocalSessionRepository
    let asked = 0
    const transcribe = sessions.transcribe
    sessions.transcribe = (...a) => {
      asked++
      return transcribe(...a)
    }
    await user.click(await screen.findByRole('button', { name: 'Speak instead of typing' }))
    await user.click(await screen.findByRole('button', { name: 'Stop recording and write it down' }))
    expect(await screen.findByText('Nothing was heard. Try again, closer to the microphone.')).toBeInTheDocument()
    expect(asked).toBe(0)
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  })

  it('turns the mic off, with what it needs, when there is no way to hear you', async () => {
    const { db, project, agent } = await setup()
    hw.canRecord = false
    renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const mic = await screen.findByRole('button', { name: 'Speak instead of typing' })
    await waitFor(() => expect(mic).toBeDisabled())
    expect(mic).toHaveAttribute('title', expect.stringContaining('whisper.cpp or Whisper'))
  })
})

describe('Reading replies aloud', () => {
  const spoken: string[] = []
  beforeEach(() => {
    spoken.length = 0
    localStorage.clear()
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string
      constructor(text: string) {
        this.text = text
      }
    })
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak: (u: { text: string }) => spoken.push(u.text), cancel: () => {} } })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(window, 'speechSynthesis')
  })

  it('speaks new replies only while it is on, and remembers it for the chat', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const box = await screen.findByRole('textbox', { name: 'Message' })
    await user.type(box, 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    const toggle = screen.getByRole('button', { name: 'Read replies aloud' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(spoken).toEqual([]) // what was there already isn't read

    await user.type(box, 'Thanks{Enter}')
    await waitFor(() => expect(spoken).toEqual(['Done.']))
    const id = (r.container.sessions as LocalSessionRepository).sessions[0]!.id
    expect(localStorage.getItem(`scraptron.readAloud.${id}`)).toBe('1')

    await user.click(toggle)
    await user.type(box, 'Once more{Enter}')
    await waitFor(() => expect(screen.getAllByText('Done.')).toHaveLength(2))
    expect(spoken).toEqual(['Done.'])
  })
})
