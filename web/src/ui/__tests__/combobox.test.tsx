import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp } from '@/test/render-app'
import { Combobox, Field } from '@/ui/molecules'
import { Dialog } from '@/ui/organisms'

const NAMES = ['Ada', 'Barbara', 'Dennis', 'Frances', 'Grace', 'Ken', 'Linus', 'Margaret', 'Alan']

function Picker({ inDialog = false }: { inDialog?: boolean }) {
  const [v, setV] = useState('')
  const box = (
    <Field label="Agent">
      <Combobox value={v} onChange={setV} placeholder="Pick an agent" options={NAMES.map((n) => ({ value: n.toLowerCase(), label: n, keywords: `${n.toLowerCase()}-handle` }))} />
    </Field>
  )
  return inDialog ? <Dialog open onOpenChange={() => {}} title="Pick" closeLabel="Close">{box}</Dialog> : box
}

describe('Combobox', () => {
  it('filters a long list as you type and picks with the keyboard', async () => {
    const user = userEvent.setup()
    renderApp(<Picker />)
    const box = screen.getByRole('combobox', { name: 'Agent' })
    expect(box).toHaveTextContent('Pick an agent')
    await user.click(box)
    const search = screen.getByRole('searchbox', { name: 'Search the list' })
    expect(search).toHaveFocus()
    await user.type(search, 'mar')
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['Margaret'])
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(box).toHaveTextContent('Margaret')
    expect(box).toHaveFocus()
  })

  it('matches hidden keywords, says when nothing matches, and moves with the arrows', async () => {
    const user = userEvent.setup()
    renderApp(<Picker />)
    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    await user.type(screen.getByRole('searchbox'), 'linus-handle')
    expect(screen.getByRole('option', { name: 'Linus' })).toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox'))
    await user.type(screen.getByRole('searchbox'), 'zzz')
    expect(screen.getByText('Nothing matches. Try another word.')).toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox'))
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveTextContent('Dennis')
  })

  it('starts a search when you type on the closed box', async () => {
    const user = userEvent.setup()
    renderApp(<Picker />)
    screen.getByRole('combobox', { name: 'Agent' }).focus()
    await user.keyboard('g')
    expect(screen.getByRole('searchbox')).toHaveValue('g')
  })

  it('closes on Escape inside a dialog without closing the dialog', async () => {
    const user = userEvent.setup()
    renderApp(<Picker inDialog />)
    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Pick' })).toBeInTheDocument()
  })

  it('floats out of the scrolling dialog body but stays in the dialog, and picks with a click', async () => {
    const user = userEvent.setup()
    renderApp(<Picker inDialog />)
    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    const list = screen.getByRole('listbox')
    const dialog = screen.getByRole('dialog', { name: 'Pick' })
    expect(dialog).toContainElement(list)
    expect(dialog.querySelector('[data-dialog-body]')).not.toContainElement(list)
    expect(list.closest('[data-popup-open]')).toHaveStyle({ position: 'fixed' })
    await user.click(within(list).getByRole('option', { name: 'Grace' }))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveTextContent('Grace')
  })

  it('can be searched even when the list is short', async () => {
    const user = userEvent.setup()
    renderApp(<Field label="Status"><Combobox value="a" onChange={() => {}} options={[{ value: 'a', label: 'Open' }, { value: 'b', label: 'Closed' }]} /></Field>)
    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    expect(screen.getByRole('searchbox')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Open' })).toHaveAttribute('aria-selected', 'true')
  })
})
