import { screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/**
 * Picks an option from one of the app's dropdowns (they are all `Combobox`es, not native selects): opens it and
 * clicks the option whose label, or value, is `option`.
 */
export async function choose(user: UserEvent, box: HTMLElement, option: string) {
  await user.click(box)
  const list = await screen.findByRole('listbox')
  const found = within(list).getAllByRole('option').find((o) => o.getAttribute('aria-label') === option || o.getAttribute('data-value') === option)
  if (!found) throw new Error(`No option "${option}" in ${box.getAttribute('aria-label') ?? 'the dropdown'}`)
  await user.click(found)
}
