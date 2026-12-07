import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { BackupsCard } from '@/features/people/backups-card'
import { renderApp } from '@/test/render-app'

describe('Backups', () => {
  it('turns on a daily backup into a folder, backs up now, and keeps the newest', async () => {
    const people = new LocalPeople()
    const user = userEvent.setup()
    renderApp(<BackupsCard />, { people })
    expect(await screen.findByText('No backup yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: 'Back up every day' }))
    expect(await screen.findByText(/Pick the folder backups go to/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Folder'), '~/Backups/scraptron')
    await user.clear(screen.getByLabelText('Keep'))
    await user.type(screen.getByLabelText('Keep'), '2')
    await user.click(screen.getByRole('switch', { name: 'Back up every day' }))
    await waitFor(() => expect(people.backup).toMatchObject({ enabled: true, folder: '~/Backups/scraptron', keep: 2 }))
    for (const n of [1, 2, 3]) {
      await user.click(screen.getByRole('button', { name: 'Back up now' }))
      expect(await screen.findByText(`Backed up to scraptron-${n}.backup.`)).toBeInTheDocument()
    }
    const files = await screen.findByRole('list', { name: 'Backups in the folder' })
    await waitFor(() => expect(within(files).getAllByRole('listitem')).toHaveLength(2))
    expect(screen.getByText(/scraptron restore FILE --replace/)).toBeInTheDocument()
  })
})
