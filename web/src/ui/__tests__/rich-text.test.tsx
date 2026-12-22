import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { IntlProvider } from 'use-intl'
import { describe, expect, it, vi } from 'vitest'
import messages from '@/i18n/messages/en.json'
import { domToMarkdown, markdownToDom } from '../rich-text/markdown-dom'
import { RichTextField } from '../rich-text/field'

const roundTrip = (md: string) => {
  const box = document.createElement('div')
  box.append(markdownToDom(md))
  return { md: domToMarkdown(box), box }
}

describe('Markdown in and out of the editor', () => {
  it.each([
    ['words', 'One line\nand the next\n\nAnother paragraph'],
    ['marks', 'Some **bold**, _slanted_ and `code`, a [link](https://example.com/a_b), and **_both_**'],
    ['headings', '# One\n\n## Two\n\n#### Four'],
    ['lists in lists', '- a\n  - b\n    - c\n- d\n\n1. one\n2. two'],
    ['a checklist', '- [x] done\n- [ ] not yet'],
    ['code', '```ts\nconst a = 1\n\n  if (a < 2) b()\n```'],
    ['a quote', '> said\n> twice'],
    ['a table and a rule, kept as written', '| a | b |\n| --- | --- |\n| 1 | **2** |\n\n---'],
    ['an image, kept as written', 'See ![shot](https://example.com/x.png)'],
  ])('keeps %s', (_, md) => {
    expect(roundTrip(md).md).toBe(md)
  })

  it('never makes markup or an unsafe link out of the text', () => {
    const { box, md } = roundTrip('<img src=x onerror=alert(1)> [x](javascript:alert)')
    expect(box.querySelector('img,a')).toBeNull()
    expect(md).toBe('<img src=x onerror=alert(1)> [x](javascript:alert)')
  })

  it('reads what browsers make: b and i, div lines, spaces outside the marks', () => {
    const box = document.createElement('div')
    const add = (tag: string, ...c: (Node | string)[]) => { const e = document.createElement(tag); e.append(...c); return e }
    box.append(add('div', 'a', add('b', ' big '), 'b'), add('div', add('br')), add('div', add('i', 'x')))
    expect(domToMarkdown(box)).toBe('a **big** b\n\n_x_')
  })
})

function Host({ onSave }: { onSave: (v: string) => Promise<boolean> }) {
  const [v, setV] = useState('Some **bold** words')
  return <IntlProvider locale="en" messages={messages}><RichTextField label="Description" value={v} onChange={setV} onSave={() => onSave(v)} /></IntlProvider>
}

describe('A text you click to edit', () => {
  it('reads as formatted text, opens on a click, and saves by itself', async () => {
    const user = userEvent.setup()
    const save = vi.fn(async () => true)
    render(<Host onSave={save} />)
    expect(screen.getByText('bold').tagName).toBe('STRONG')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await user.click(screen.getByText('bold'))
    const box = screen.getByRole('textbox', { name: 'Description' })
    expect(box).toHaveFocus()
    await user.type(box, '!')
    await user.click(screen.getByRole('button', { name: 'Save Description' }))
    expect(save).toHaveBeenCalledWith(expect.stringContaining('!'))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('puts the old text back on Cancel, and stays open when saving fails', async () => {
    const user = userEvent.setup()
    render(<Host onSave={async () => false} />)
    await user.click(screen.getByRole('button', { name: 'Edit Description' }))
    await user.type(screen.getByRole('textbox'), ' more')
    await user.click(screen.getByRole('button', { name: 'Save Description' }))
    // Escape keeps what was typed.
    await user.type(screen.getByRole('textbox'), '{Escape}')
    expect(screen.getByRole('textbox')).toHaveTextContent('more')
    await user.click(screen.getByRole('button', { name: 'Cancel editing Description' }))
    expect(screen.queryByText(/more/)).not.toBeInTheDocument()
    expect(screen.getByText('bold')).toBeInTheDocument()
  })
})
