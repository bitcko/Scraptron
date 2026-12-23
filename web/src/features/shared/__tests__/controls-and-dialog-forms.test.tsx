import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { createContainer } from '@/composition/container'
import { TeamsScreen } from '@/features/teams/components/teams-screen'
import { checkSlug } from '@/features/tools/check-slug'
import { ToolsScreen } from '@/features/tools/tools-screen'
import { renderApp } from '@/test/render-app'
import { Button, CodeInput, Input, PasswordInput } from '@/ui/atoms'
import { buttonLook } from '@/ui/atoms/button-look'
import { Combobox, DatePicker, Select } from '@/ui/molecules'

const heights = (el: Element) => el.className.split(/\s+/).filter((c) => /^h-/.test(c))

describe('Controls', () => {
  it('are all as tall as each other, whatever their kind or size', () => {
    render(<Button size="icon" aria-label="Icon" />)
    render(<Button size="sm">Small</Button>)
    render(<Button>Normal</Button>)
    for (const b of screen.getAllByRole('button')) expect(heights(b)).toEqual(['h-8'])
    expect(buttonLook({ size: 'sm' }).split(' ')).toContain('h-8')
  })

  it('inputs, dropdowns and pickers match the buttons', () => {
    renderApp(
      <>
        <Input aria-label="Text" />
        <PasswordInput aria-label="Password" />
        <CodeInput aria-label="Code" />
        <Select aria-label="Plain" className="h-8 w-28"><option value="a">A</option></Select>
        <Combobox aria-label="Compact" size="sm" value="" onChange={() => undefined} options={[]} />
        <DatePicker label="Due" value="" onChange={() => undefined} />
      </>,
    )
    const all = [...['Text', 'Password', 'Code'].map((n) => screen.getByLabelText(n)), ...screen.getAllByRole('combobox'), screen.getByRole('button', { name: /^Due/ })]
    expect(all).toHaveLength(6)
    for (const c of all) expect(heights(c)).toEqual(['h-8'])
  })
})

describe('Forms in dialogs', () => {
  it('a click on the words "Members" or "Colour" changes nothing in the team form', async () => {
    const db = new LocalDb()
    const made = await createContainer({ mode: 'local', db }).agents.create({ name: 'backend-dev' })
    if (!made.ok) throw new Error('setup')
    const user = userEvent.setup()
    renderApp(<TeamsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: 'New team' }))[0]!)
    const d = await screen.findByRole('dialog', { name: 'New team' })
    const color = within(d).getByRole('textbox', { name: 'Colour' })
    await user.clear(color)
    await user.type(color, '#123456')
    await user.click(within(d).getByText('Colour'))
    await user.click(within(d).getByText('Members'))
    expect(color).toHaveValue('#123456')
    expect(within(d).getByRole('checkbox', { name: /backend-dev/ })).not.toBeChecked()
  })

  it('the MCP server and skill forms say next to each field what is missing, and save nothing', async () => {
    const db = new LocalDb()
    const user = userEvent.setup()
    renderApp(<ToolsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: 'Add MCP server' }))[0]!)
    let d = await screen.findByRole('dialog', { name: 'Add an MCP server' })
    expect(within(d).queryByRole('alert')).toBeNull()
    await user.click(within(d).getByRole('button', { name: 'Save' }))
    expect(within(d).getAllByRole('alert').map((x) => x.textContent)).toEqual(['Name the server with lowercase letters, digits and dashes (like github or browser), 40 at most.', 'Say which program starts the server, like npx.'])
    await user.type(within(d).getByLabelText('Program'), 'npx')
    expect(within(d).getAllByRole('alert')).toHaveLength(1)
    expect(db.mcp).toHaveLength(0)
    await user.click(within(d).getByRole('button', { name: 'Cancel' }))

    await user.click((await screen.findAllByRole('button', { name: 'Write a skill' }))[0]!)
    d = await screen.findByRole('dialog', { name: 'Write a skill' })
    await user.click(within(d).getByRole('button', { name: 'Save' }))
    expect(within(d).getAllByRole('alert')).toHaveLength(2)
    expect(db.skills).toHaveLength(0)
  })

  it('takes the same names as the server', () => {
    for (const ok of ['github', 'a', '1-x', 'x-', ' release-steps ']) expect(checkSlug(ok, 40)).toBe(true)
    for (const bad of ['', '-x', 'Git', 'a b', 'a'.repeat(41)]) expect(checkSlug(bad, 40)).toBe(false)
  })
})
