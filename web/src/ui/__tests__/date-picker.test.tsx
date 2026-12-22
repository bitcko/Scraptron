import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { IntlProvider } from 'use-intl'
import { describe, expect, it } from 'vitest'
import { dueIso, dueText, dueValue } from '@/domain/services'
import messages from '@/i18n/messages/en.json'
import { addMonths, monthWeeks } from '../molecules/calendar'
import { DatePicker, DateTimePicker, TimePicker } from '../molecules/date-picker'

function Host({ kind, start, step }: { kind: 'date' | 'time' | 'both'; start: string; step?: number }) {
  const [v, setV] = useState(start)
  const P = kind === 'date' ? DatePicker : kind === 'time' ? TimePicker : DateTimePicker
  return <IntlProvider locale="en" messages={messages}><P label="When" value={v} onChange={setV} {...(step && { step })} /><output>{v}</output></IntlProvider>
}
const value = () => screen.getByRole('status').textContent
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /^When/ }))
  return screen.findByRole('dialog', { name: 'When' })
}

describe('The date and time pickers', () => {
  it('picks a day with the keyboard, across months, and clears it', async () => {
    const user = userEvent.setup()
    render(<Host kind="date" start="2027-01-31" />)
    await open(user)
    await user.keyboard('{PageDown}{ArrowRight}{Enter}')
    expect(value()).toBe('2027-03-01')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear When' }))
    expect(value()).toBe('')
  })

  it('picks an hour only, and closes', async () => {
    const user = userEvent.setup()
    render(<Host kind="time" start="09:00" step={60} />)
    const box = await open(user)
    expect(within(box).queryByRole('listbox', { name: 'Minutes' })).not.toBeInTheDocument()
    await user.keyboard('{ArrowDown}')
    expect(value()).toBe('10:00')
    await user.click(within(box).getByRole('option', { name: '17:00' }))
    expect(value()).toBe('17:00')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('adds a time to a day, and takes it off again', async () => {
    const user = userEvent.setup()
    render(<Host kind="both" start="2026-12-24" />)
    const box = await open(user)
    await user.click(within(within(box).getByRole('listbox', { name: 'Hour' })).getByRole('option', { name: '14' }))
    await user.click(within(within(box).getByRole('listbox', { name: 'Minutes' })).getByRole('option', { name: '30' }))
    expect(value()).toBe('2026-12-24T14:30')
    await user.click(within(box).getByRole('button', { name: 'No time' }))
    expect(value()).toBe('2026-12-24')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('knows its months', () => {
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
    expect(monthWeeks('2026-12-22', 1)[0]).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
  })
})

describe('A due date', () => {
  it('is a day, or a day and a time, and comes back the same', () => {
    expect(dueIso('2026-12-24')).toBe('2026-12-24T12:00:00Z')
    expect(dueValue('2026-12-24T12:00:00Z')).toBe('2026-12-24')
    expect(dueText('2026-12-24T12:00:00Z')).not.toContain(':')
    // Every hour, so whichever one is noon UTC here is among them.
    for (let h = 0; h < 24; h++) {
      const v = `2026-12-24T${String(h).padStart(2, '0')}:00`
      expect(dueValue(dueIso(v))).toBe(v)
    }
    expect(dueText(dueIso('2026-12-24T14:30')!)).toContain('14:30')
    expect([dueIso(''), dueValue(null)]).toEqual([null, ''])
  })
})
