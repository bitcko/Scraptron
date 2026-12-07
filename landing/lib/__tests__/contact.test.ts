import { describe, expect, it } from 'vitest'
import { REASONS, contactBody, contactSubject, mailtoHref, reasonFrom, validateContact, type ContactForm } from '../contact'

const good: ContactForm = { name: 'Ada Lovelace', email: 'ada@example.com', organization: '', reason: 'demo', message: 'I would like to see the board and the review.' }

describe('contact form', () => {
  it('picks the reason from the address, or a demo', () => {
    expect(reasonFrom('install')).toBe('install')
    expect(reasonFrom(['other', 'demo'])).toBe('other')
    expect(reasonFrom('sales')).toBe('demo')
    expect(reasonFrom(undefined)).toBe('demo')
  })

  it('offers three reasons, and older links land on the nearest one', () => {
    expect(REASONS.map((r) => r.id)).toEqual(['install', 'demo', 'other'])
    expect(reasonFrom('support')).toBe('install')
    expect(reasonFrom('licence')).toBe('install')
    expect(reasonFrom('collaborate')).toBe('other')
  })

  it('accepts a complete form', () => {
    expect(validateContact(good)).toEqual({})
  })

  it('says what is missing or wrong, field by field', () => {
    const e = validateContact({ name: ' ', email: 'ada@', organization: 'x'.repeat(121), reason: 'sales' as never, message: 'Hi' })
    expect(Object.keys(e).sort()).toEqual(['email', 'message', 'name', 'organization', 'reason'])
    expect(e.email).toMatch(/name@example\.com/)
    expect(validateContact({ ...good, email: '' }).email).toBe('Write your email, so we can answer.')
    expect(validateContact({ ...good, message: 'x'.repeat(4001) }).message).toMatch(/4000/)
  })

  it('writes the subject and body from the form', () => {
    expect(contactSubject(good)).toBe('Scraptron: A demo (Ada Lovelace)')
    expect(contactBody(good)).toBe('I would like to see the board and the review.\n\n--\nName: Ada Lovelace\nEmail: ada@example.com\nReason: A demo')
    expect(contactBody({ ...good, organization: 'Analytical Engines' })).toContain('Organization: Analytical Engines')
  })

  it('encodes every part of the mailto link, so nothing in the message adds headers', () => {
    const href = mailtoHref('hello@example.com', { ...good, message: 'Hi & bye?\ncc=evil@example.com' })
    expect(href.startsWith('mailto:hello@example.com?subject=')).toBe(true)
    expect(href).not.toMatch(/\n|&cc=/)
    const url = new URL(href)
    expect(url.searchParams.get('body')).toContain('Hi & bye?\ncc=evil@example.com')
    expect(url.searchParams.get('subject')).toBe('Scraptron: A demo (Ada Lovelace)')
  })
})
