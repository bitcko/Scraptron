import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { renderApp } from '@/test/render-app'
import { Field, Select } from '@/ui/molecules'

function RoleForm({ onSave }: { onSave: (v: { role: string }) => void }) {
  const { register, handleSubmit, reset } = useForm({ defaultValues: { role: 'editor' } })
  return (
    <form onSubmit={handleSubmit(onSave)}>
      <Field label="Role">
        <Select {...register('role')}>
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
          {['manager'].map((r) => <option key={r} value={r}>{`Project ${r}`}</option>)}
        </Select>
      </Field>
      <button type="button" onClick={() => reset({ role: 'viewer' })}>Reset</button>
      <button type="submit">Save</button>
    </form>
  )
}

describe('Select', () => {
  it('works with register: shows the default, searches, picks and resets', async () => {
    const user = userEvent.setup()
    let saved: { role: string } | undefined
    renderApp(<RoleForm onSave={(v) => { saved = v }} />)
    const box = screen.getByRole('combobox', { name: 'Role' })
    expect(box).toHaveTextContent('Editor')

    await user.click(box)
    await user.type(screen.getByRole('searchbox'), 'proj')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Project manager'])
    await user.keyboard('{Enter}')
    expect(box).toHaveTextContent('Project manager')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(saved).toEqual({ role: 'manager' })

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByRole('combobox', { name: 'Role' })).toHaveTextContent('Viewer')
  })

  it('calls onChange with the picked value, and stays on the prompt when its value is fixed', async () => {
    const user = userEvent.setup()
    const moved: string[] = []
    function Bar() {
      const [kind, setKind] = useState('')
      return (
        <>
          <Select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Any kind</option>
            <option value="story">Story</option>
          </Select>
          <Select aria-label="Move to…" value="" onChange={(e) => moved.push(e.target.value)}>
            <option value="">Move to…</option>
            <option value="review">Review</option>
          </Select>
        </>
      )
    }
    renderApp(<Bar />)
    await user.click(screen.getByRole('combobox', { name: 'Kind' }))
    await user.click(screen.getByRole('option', { name: 'Story' }))
    expect(screen.getByRole('combobox', { name: 'Kind' })).toHaveTextContent('Story')

    await user.click(screen.getByRole('combobox', { name: 'Move to…' }))
    await user.click(screen.getByRole('option', { name: 'Review' }))
    expect(moved).toEqual(['review'])
    expect(screen.getByRole('combobox', { name: 'Move to…' })).toHaveTextContent('Move to…')
  })
})
