import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { MAX_ATTACHMENT_BYTES, type Agent, type Project } from '@/domain/models'
import { createContainer } from '@/composition/container'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { attachmentsOf } from '@/features/chat/attachments-of'
import { renderApp } from '@/test/render-app'

async function setup() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, project: p.value as Project, agent: a.value as Agent }
}

const file = (name: string, text = 'hello') => new File([text], name)
const picker = () => screen.getByLabelText('Attach files', { selector: 'input' }) as HTMLInputElement

describe('Files in a chat', () => {
  it('attaches files, lets you take one back, and sends the rest with the message', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const sessions = r.container.sessions as LocalSessionRepository
    const box = await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.getByRole('button', { name: 'Attach files' })).toBeInTheDocument()

    await user.upload(picker(), [file('notes.md', '# Login'), file('old.txt')])
    const pending = await screen.findByRole('list', { name: 'Files to send' })
    await waitFor(() => expect(within(pending).getAllByRole('listitem')).toHaveLength(2))
    expect(pending).toHaveTextContent('notes.md')
    await waitFor(() => expect(within(pending).queryByLabelText('Uploading')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Remove old.txt' }))
    expect(within(pending).getAllByRole('listitem')).toHaveLength(1)
    // Taken back from the server too.
    await waitFor(() => expect(sessions.files.map((f) => f.attachment.name)).toEqual(['notes.md']))

    await user.type(box, 'Read my notes{Enter}')
    await screen.findByText('Hi, I am Sara.')
    expect(screen.queryByRole('list', { name: 'Files to send' })).not.toBeInTheDocument()
    const sent = await screen.findByRole('list', { name: '1 attached file' })
    expect(within(sent).getByRole('link', { name: /notes\.md/ })).toHaveAttribute('download', 'notes.md')

    const s = sessions.sessions[0]!
    expect(attachmentsOf(s.messages[0]!.data).map((a) => [a.name, a.mime])).toEqual([['notes.md', 'text/markdown']])
    expect(sessions.files[0]!.session).toBe(s.id) // the chat's now
  })

  it('sends files alone, with no words', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    const sessions = r.container.sessions as LocalSessionRepository
    const box = await screen.findByRole('textbox', { name: 'Message' })
    await user.type(box, 'Hello{Enter}')
    await screen.findByText('Hi, I am Sara.')

    await user.upload(picker(), file('screen.png'))
    const send = screen.getByRole('button', { name: /Send/ })
    await waitFor(() => expect(send).toBeEnabled())
    await user.click(send)
    await screen.findByText('Here are some files.')
    const sent = await screen.findByRole('list', { name: '1 attached file' })
    // A picture opens in place rather than downloading.
    expect(within(sent).getByRole('link', { name: /screen\.png/ })).not.toHaveAttribute('download')
    expect(attachmentsOf(sessions.sessions[0]!.messages.at(-2)!.data)[0]!.mime).toBe('image/png')
  })

  it('lets the CEO Manager take files too, for a new chat and the next message', async () => {
    const user = userEvent.setup()
    const { db, project } = await setup()
    const manager = { id: 'manager', name: 'ceo-manager', display_name: 'CEO Manager', project_ids: [], team_ids: [] } as unknown as Agent
    const r = renderApp(<ChatPanel agent={manager} projects={[project]} manager />, { db })
    const sessions = r.container.sessions as LocalSessionRepository
    const box = await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.getByRole('button', { name: 'Attach files' })).toBeInTheDocument()

    await user.upload(picker(), file('brief.pdf', '%PDF'))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Files to send' })).queryByLabelText('Uploading')).not.toBeInTheDocument())
    await user.type(box, 'Plan from this brief{Enter}')
    await screen.findByText('Hi, I am your CEO Manager.')
    const s = sessions.sessions[0]!
    expect(s.agent_id).toBe('manager')
    expect(attachmentsOf(s.messages[0]!.data).map((a) => [a.name, a.mime])).toEqual([['brief.pdf', 'application/pdf']])

    // The next message in the same chat carries its own.
    await user.upload(picker(), file('roadmap.docx'))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Files to send' })).queryByLabelText('Uploading')).not.toBeInTheDocument())
    await user.type(box, 'And this one{Enter}')
    await waitFor(() => expect(sessions.files.map((f) => [f.attachment.name, f.session])).toEqual([['brief.pdf', s.id], ['roadmap.docx', s.id]]))
  })

  it('refuses a file over 20 MB and says what to do', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await screen.findByRole('textbox', { name: 'Message' })
    const big = file('video.mov')
    Object.defineProperty(big, 'size', { value: MAX_ATTACHMENT_BYTES + 1 })
    await user.upload(picker(), big)
    expect(await screen.findByText(/video\.mov is over 20 MB/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Files to send' })).not.toBeInTheDocument()
    expect((r.container.sessions as LocalSessionRepository).files).toEqual([])
  })
})
