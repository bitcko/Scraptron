import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { renderApp } from '@/test/render-app'
import { Avatar } from '@/ui/atoms'
import { searchEmoji } from '@/ui/emoji'
import { ROBOT_AVATARS, robotIndex } from '@/ui/robot-avatars'

async function newAgent(name: string) {
  const user = userEvent.setup()
  const r = renderApp(<AgentsScreen />)
  await user.click((await screen.findAllByRole('button', { name: 'New agent' }))[0]!)
  const form = await screen.findByRole('dialog', { name: 'New agent' })
  await user.type(within(form).getByLabelText('Name'), name)
  return { user, r, form }
}

describe('Avatar picker', () => {
  it('gives a new agent one of the robots', async () => {
    const { user, r, form } = await newAgent('robo-dev')
    await user.click(within(form).getByRole('button', { name: 'Change avatar' }))
    const picker = within(form).getByRole('dialog', { name: 'Choose an avatar' })
    expect(within(picker).getAllByRole('button', { name: /^Robot \d+$/ })).toHaveLength(20)
    await user.click(within(picker).getByRole('button', { name: 'Robot 5' }))
    expect(within(form).queryByRole('dialog', { name: 'Choose an avatar' })).not.toBeInTheDocument()
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    await screen.findByText('robo-dev')
    expect(r.db.agents.find((a) => a.name === 'robo-dev')!.avatar).toBe('robot:05')
  })

  it('finds an emoji by a word, and Escape closes only the picker', async () => {
    const { user, r, form } = await newAgent('fox-dev')
    await user.click(within(form).getByRole('button', { name: 'Change avatar' }))
    await user.click(within(form).getByRole('tab', { name: 'Emoji' }))
    await user.type(within(form).getByLabelText('Search emoji'), 'fox')
    await user.click(within(form).getByRole('button', { name: '🦊' }))
    // Escape closes the picker, not the form.
    await user.click(within(form).getByRole('button', { name: 'Change avatar' }))
    await user.keyboard('{Escape}')
    expect(within(form).queryByRole('dialog', { name: 'Choose an avatar' })).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'New agent' })).toBeInTheDocument()
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    await screen.findByText('fox-dev')
    expect(r.db.agents.find((a) => a.name === 'fox-dev')!.avatar).toBe('🦊')
  })

  it('takes any emoji typed in, and can go back to initials', async () => {
    const { user, r, form } = await newAgent('typed-dev')
    await user.click(within(form).getByRole('button', { name: 'Change avatar' }))
    await user.click(within(form).getByRole('tab', { name: 'Emoji' }))
    await user.type(within(form).getByLabelText('Other emoji'), '🦩{Enter}')
    await user.click(within(form).getByRole('button', { name: 'Change avatar' }))
    expect(within(form).getByLabelText('Other emoji')).toHaveValue('🦩')
    await user.click(within(form).getByRole('button', { name: 'Use initials' }))
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    await screen.findByText('typed-dev')
    expect(r.db.agents.find((a) => a.name === 'typed-dev')!.avatar).toBe('')
  })
})

describe('Robot avatars', () => {
  it('are twenty values that fit the server\'s avatar text', () => {
    expect(ROBOT_AVATARS).toHaveLength(20)
    expect(new Set(ROBOT_AVATARS).size).toBe(20)
    for (const a of ROBOT_AVATARS) expect(a.length).toBeLessThanOrEqual(16)
    expect([robotIndex('robot:01'), robotIndex('robot:20'), robotIndex('robot:21'), robotIndex('🦊'), robotIndex('')]).toEqual([0, 19, null, null, null])
  })

  it('draw as pictures, while emoji and initials stay text', () => {
    const { container, rerender } = render(<Avatar text="robot:07" color="#5a3bd0" />)
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.textContent).toBe('')
    for (const a of ROBOT_AVATARS) {
      rerender(<Avatar text={a} color="#5a3bd0" />)
      expect(container.querySelectorAll('svg path, svg rect, svg circle, svg ellipse').length).toBeGreaterThan(3)
    }
    rerender(<Avatar text="🦊" color="#5a3bd0" />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container.textContent).toBe('🦊')
  })

  it('emoji search matches words by their start', () => {
    expect(searchEmoji('rob')).toContain('🤖')
    expect(searchEmoji('sec')).toEqual(expect.arrayContaining(['🔒', '🛡️', '🕵️']))
    expect(searchEmoji('  ')).toEqual([])
  })
})
