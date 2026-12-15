import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { useAction } from '@/features/shared/use-action'
import { renderApp } from '@/test/render-app'

function Failing() {
  const run = useAction(async () => {
    throw new Error('main conflicts with the branch')
  })
  return (
    <button type="button" onClick={() => void run.execute()}>
      Merge
    </button>
  )
}

describe('error toasts', () => {
  it('stay until closed, so a later toast cannot push them away unread', async () => {
    const spy = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    renderApp(<Failing />)
    await user.click(screen.getByRole('button', { name: 'Merge' }))
    expect(spy).toHaveBeenCalledWith(expect.any(String), { duration: Infinity })
    spy.mockRestore()
  })
})
