import { describe, expect, it, vi } from 'vitest'
import { SendLimits, captchaFrom, formFrom, sendContact } from '../contact-send'

const good = { name: ' Ada ', email: 'ada@example.com', organization: '', reason: 'demo', message: 'I would like to see the board.' }
const reply = (status: number, body: object) => Promise.resolve(new Response(JSON.stringify(body), { status }))

describe('sending the contact form', () => {
  it('posts the checked form to the server and passes its answer on', async () => {
    const f = vi.fn(() => reply(200, { message: 'Thanks, on its way.' }))
    const r = await sendContact('https://app.example.com/api/contact', good, f as never)
    expect(r).toEqual({ status: 200, body: { message: 'Thanks, on its way.' } })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://app.example.com/api/contact')
    expect(JSON.parse(init.body as string)).toEqual({ ...good, name: 'Ada' })
  })

  it('passes the reCAPTCHA token on to the server, and only a string one', async () => {
    const f = vi.fn(() => reply(200, {}))
    await sendContact('https://x/api/contact', { ...good, captcha: ' tok ' }, f as never)
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).captcha).toBe('tok')
    expect(captchaFrom({ captcha: 5 })).toBe('')
    expect(captchaFrom({ captcha: 'x'.repeat(4001) })).toBe('')
    expect(captchaFrom(null)).toBe('')
  })

  it('refuses a bad form without calling the server', async () => {
    const f = vi.fn()
    const r = await sendContact('https://app.example.com/api/contact', { ...good, message: 'hi' }, f as never)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/10 characters/)
    expect(f).not.toHaveBeenCalled()
    expect((await sendContact('https://x/api/contact', 'nope', f as never)).status).toBe(400)
  })

  it('is off without an address, and says so when the server fails', async () => {
    expect((await sendContact('', good)).status).toBe(404)
    expect((await sendContact('https://x/api/contact', good, (() => reply(500, {})) as never)).status).toBe(502)
    expect((await sendContact('https://x/api/contact', good, (() => Promise.reject(new Error('down'))) as never)).status).toBe(502)
    const busy = await sendContact('https://x/api/contact', good, (() => reply(429, { error: 'Wait.' })) as never)
    expect(busy).toEqual({ status: 429, body: { error: 'Wait.' } })
  })

  it('keeps only string fields, so nothing else reaches the server', () => {
    expect(formFrom({ ...good, to: 'x@y.z', name: 5 })).toEqual({ name: '', email: good.email, organization: '', reason: 'demo', message: good.message })
    expect(formFrom(null)).toBeNull()
  })

  it('limits how often one visitor sends', () => {
    const l = new SendLimits(2, 1000)
    expect([l.take('a', 0), l.take('a', 1), l.take('a', 2), l.take('b', 2)]).toEqual([true, true, false, true])
    expect(l.take('a', 1500)).toBe(true)
  })
})
