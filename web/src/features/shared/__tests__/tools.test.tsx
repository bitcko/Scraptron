import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { createContainer } from '@/composition/container'
import { ToolsScreen } from '@/features/tools/tools-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

async function world() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!a.ok) throw new Error('setup')
  return { db, sara: a.value }
}

describe('Tools', () => {
  it('adds an MCP server with a key kept secret, and gives it to an agent', async () => {
    const { db, sara } = await world()
    const user = userEvent.setup()
    renderApp(<ToolsScreen />, { db })
    expect(await screen.findByText('No MCP servers yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add MCP server' }))
    const d = await screen.findByRole('dialog', { name: 'Add an MCP server' })
    await user.type(within(d).getByLabelText('Name'), 'Git Hub')
    await user.type(within(d).getByLabelText('Program'), 'npx')
    await user.type(within(d).getByLabelText('Arguments'), '-y{Enter}@modelcontextprotocol/server-github')
    await user.click(within(d).getByRole('button', { name: 'Add a variable' }))
    await user.type(within(d).getByLabelText('Name', { selector: 'input[aria-label="Name"]' }), 'GITHUB_TOKEN')
    await user.type(within(d).getByLabelText('Value of GITHUB_TOKEN'), 'ghp_secret')
    await user.click(within(d).getByRole('checkbox', { name: 'Sara' }))
    await user.click(within(d).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Name the server with lowercase letters/)).toBeInTheDocument()
    await user.clear(within(d).getAllByLabelText('Name')[0]!)
    await user.type(within(d).getAllByLabelText('Name')[0]!, 'github')
    await user.click(within(d).getByRole('button', { name: 'Save' }))
    const list = await screen.findByRole('list', { name: 'MCP servers' })
    expect(within(list).getByText('github')).toBeInTheDocument()
    expect(within(list).getByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(list.textContent).not.toContain('ghp_secret')
    expect(within(list).getByText('used in 1 place')).toBeInTheDocument()
    expect(db.mcp[0]).toMatchObject({ args: ['-y', '@modelcontextprotocol/server-github'], agent_ids: [sara.id], secrets: { GITHUB_TOKEN: 'ghp_secret' } })

    // A remote one needs an https address.
    await user.click(screen.getByRole('button', { name: 'Add MCP server' }))
    const d2 = await screen.findByRole('dialog', { name: 'Add an MCP server' })
    await user.type(within(d2).getByLabelText('Name'), 'docs')
    await choose(user, within(d2).getByLabelText('Kind'), 'Remote (HTTP)')
    await user.type(within(d2).getByLabelText('Address'), 'http://example.com')
    await user.click(within(d2).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/address starts with https:\/\//)).toBeInTheDocument()
  })

  it('writes a skill and brings one in from a SKILL.md', async () => {
    const { db } = await world()
    const user = userEvent.setup()
    renderApp(<ToolsScreen />, { db })
    await user.click(await screen.findByRole('button', { name: 'Write a skill' }))
    const d = await screen.findByRole('dialog', { name: 'Write a skill' })
    await user.type(within(d).getByLabelText('Name'), 'release-steps')
    await user.type(within(d).getByLabelText('When to use it'), 'Use when releasing.')
    await user.type(within(d).getByLabelText('Instructions'), 'Tag, then push.')
    await user.click(within(d).getByRole('button', { name: 'Save' }))
    const list = await screen.findByRole('list', { name: 'Skills' })
    expect(within(list).getByText('release-steps')).toBeInTheDocument()
    expect(within(list).getByText('v1')).toBeInTheDocument()

    const md = new File(['---\nname: brand-voice\ndescription: Use when writing copy.\n---\n\nWarm and short.'], 'SKILL.md', { type: 'text/markdown' })
    await user.upload(screen.getByLabelText('Bring in a SKILL.md'), md)
    expect(await within(screen.getByRole('list', { name: 'Skills' })).findByText('brand-voice')).toBeInTheDocument()
    expect(db.skills.find((k) => k.name === 'brand-voice')?.body).toBe('Warm and short.')
  })
})
