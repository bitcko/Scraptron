'use client'

import Script from 'next/script'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { LIMITS, REASONS, contactBody, contactSubject, mailtoHref, reasonFrom, validateContact, type ContactErrors, type ContactForm as Form, type Reason } from '@/lib/contact'
import { sendContact } from '@/lib/contact-send'

/** What the message box suggests writing, by reason. */
const PLACEHOLDER: Record<Reason, string> = {
  install: 'What your team builds, where it would run (your servers, your cloud, no internet), and what help you need.',
  demo: 'What you would like to see, and what your team works on.',
  other: 'A question, an idea, a bug, or how you would like to help.',
}

/** Google's reCAPTCHA v3 script, once it has loaded (`https://www.google.com/recaptcha/api.js?render=<key>`). */
interface Grecaptcha {
  ready(cb: () => void): void
  execute(key: string, opts: { action: string }): Promise<string>
}

/** A reCAPTCHA token for the contact form, or '' when Google's script isn't there or fails. */
function recaptchaToken(key: string): Promise<string> {
  const g = (window as unknown as { grecaptcha?: Grecaptcha }).grecaptcha
  if (!g) return Promise.resolve('')
  return new Promise((resolve) => {
    g.ready(() => {
      g.execute(key, { action: 'contact' }).then(resolve, () => resolve(''))
    })
  })
}

/** Sending to the Scraptron server: under way, sent (the answer), or failed (why). */
type Sent = { state: 'idle' } | { state: 'sending' } | { state: 'sent'; message: string } | { state: 'failed'; error: string }

/**
 * The contact form. With `api` (the site's `SCRAPTRON_CONTACT_API`, fixed at build time), the visitor's browser
 * sends a valid form to that Scraptron server, which emails the team; if that fails the visitor can still write
 * the email themselves. The page is static, so `?reason=` is read here, in the browser. Without
 * it, a valid form opens the visitor's own email app with the message filled in (`to`, from
 * `SCRAPTRON_CONTACT_EMAIL`). With neither, it says so and shows the message ready to copy, so nothing the
 * visitor wrote is lost. With `recaptcha` (a reCAPTCHA v3 site key), sending first asks Google for a token,
 * which the server checks.
 */
export function ContactForm({ to, api = '', reason = 'install', recaptcha = '' }: { to: string; api?: string; reason?: Reason; recaptcha?: string }) {
  const canSend = api !== ''
  const [form, setForm] = useState<Form>({ name: '', email: '', organization: '', reason, message: '' })
  const [errors, setErrors] = useState<ContactErrors>({})
  const [href, setHref] = useState('')
  const [sent, setSent] = useState<Sent>({ state: 'idle' })
  const ids = useId()
  // A link such as /contact?reason=demo picks the reason once the page is open.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('reason')
    if (asked) setForm((f) => ({ ...f, reason: reasonFrom(asked) }))
  }, [])
  const id = (k: string) => `${ids}-${k}`

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }))
    setHref('')
    if (sent.state === 'failed') setSent({ state: 'idle' })
  }

  const send = async () => {
    setSent({ state: 'sending' })
    try {
      const captcha = recaptcha ? await recaptchaToken(recaptcha) : ''
      if (recaptcha && !captcha) {
        setSent({ state: 'failed', error: 'We couldn’t check that you’re not a robot. Reload the page and try again.' })
        return
      }
      const r = await sendContact(api, captcha ? { ...form, captcha } : form)
      if (r.status === 200) setSent({ state: 'sent', message: r.body.message ?? 'Thanks, your message is on its way.' })
      else setSent({ state: 'failed', error: r.body.error ?? 'We couldn’t send your message just now.' })
    } catch {
      setSent({ state: 'failed', error: 'We couldn’t reach the site. Check your connection and try again.' })
    }
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const found = validateContact(form)
    setErrors(found)
    const first = (Object.keys(found) as (keyof Form)[])[0]
    if (first) {
      document.getElementById(id(first))?.focus()
      return
    }
    if (canSend) {
      if (sent.state !== 'sending') void send()
      return
    }
    if (!to) return setHref('none')
    const link = mailtoHref(to, form)
    setHref(link)
    window.location.href = link
  }

  const err = (k: keyof Form) =>
    errors[k] ? <p className="field-error" id={id(`${k}-error`)}>{errors[k]}</p> : null
  const described = (k: keyof Form, hint?: string) =>
    [errors[k] ? id(`${k}-error`) : '', hint ?? ''].filter(Boolean).join(' ') || undefined

  if (sent.state === 'sent') {
    return (
      <div className="contact-result" role="status">
        <p>{sent.message}</p>
        <p>We read every message and answer by email.</p>
      </div>
    )
  }

  return (
    <form className="contact-form" noValidate onSubmit={submit}>
      {canSend && recaptcha && <Script src={`https://www.google.com/recaptcha/api.js?render=${recaptcha}`} strategy="afterInteractive" />}
      <div className="field-row">
        <div className="field">
          <label htmlFor={id('name')}>Your name</label>
          <input id={id('name')} name="name" autoComplete="name" maxLength={LIMITS.name} value={form.name}
            onChange={(e) => set('name', e.target.value)} aria-invalid={!!errors.name} aria-describedby={described('name')} />
          {err('name')}
        </div>
        <div className="field">
          <label htmlFor={id('email')}>Email</label>
          <input id={id('email')} name="email" type="email" autoComplete="email" maxLength={LIMITS.email} value={form.email}
            onChange={(e) => set('email', e.target.value)} aria-invalid={!!errors.email} aria-describedby={described('email')} />
          {err('email')}
        </div>
      </div>

      <div className="field">
        <label htmlFor={id('organization')}>Organization <span className="muted">(optional)</span></label>
        <input id={id('organization')} name="organization" autoComplete="organization" maxLength={LIMITS.organization} value={form.organization}
          onChange={(e) => set('organization', e.target.value)} aria-invalid={!!errors.organization} aria-describedby={described('organization')} />
        {err('organization')}
      </div>

      <fieldset className="field reasons" aria-describedby={described('reason')}>
        <legend>What is it about?</legend>
        {REASONS.map((r) => (
          <label key={r.id} className="reason">
            <input type="radio" name="reason" value={r.id} checked={form.reason === r.id} onChange={() => set('reason', r.id)}
              id={r.id === form.reason ? id('reason') : undefined} />
            <span>{r.label}</span>
          </label>
        ))}
        {err('reason')}
      </fieldset>


      <div className="field">
        <label htmlFor={id('message')}>Message</label>
        <textarea id={id('message')} name="message" rows={6} maxLength={LIMITS.message} value={form.message}
          placeholder={PLACEHOLDER[form.reason]}
          onChange={(e) => set('message', e.target.value)} aria-invalid={!!errors.message} aria-describedby={described('message', id('message-hint'))} />
        <p className="field-hint" id={id('message-hint')}>{form.message.trim().length} of {LIMITS.message} characters</p>
        {err('message')}
      </div>

      <div className="contact-actions">
        <button type="submit" className="btn btn-primary" disabled={sent.state === 'sending'} aria-busy={sent.state === 'sending'}>
          {canSend ? (sent.state === 'sending' ? 'Sending…' : 'Send message') : to ? 'Write the email' : 'Check my message'}
        </button>
        <p className="muted contact-how">
          {canSend
            ? 'Your message goes straight to our team. We answer at the email you gave.'
            : to
              ? 'This opens your own email app with your message filled in. Nothing is sent until you send it there.'
              : 'Email isn’t set up on this site yet.'}
        </p>
      </div>
      {canSend && recaptcha && (
        <p className="muted contact-recaptcha">
          This form is protected by reCAPTCHA. Google’s <a href="https://policies.google.com/privacy">Privacy Policy</a> and{' '}
          <a href="https://policies.google.com/terms">Terms of Service</a> apply.
        </p>
      )}

      {sent.state === 'failed' && (
        <p className="contact-result contact-failed" role="alert">
          {sent.error}{' '}
          {to && <>You can also <a href={mailtoHref(to, form)}>write the email yourself</a> to <a href={`mailto:${to}`}>{to}</a>.</>}
        </p>
      )}

      {href === 'none' && (
        <div className="contact-result" role="status">
          <p>Your message is ready, but this site has no email address to send it to yet. Copy it and keep it for now:</p>
          <textarea readOnly rows={6} value={`${contactSubject(form)}\n\n${contactBody(form)}`} aria-label="Your message, ready to copy" />
        </div>
      )}
      {href && href !== 'none' && (
        <p className="contact-result" role="status">
          Your email app should open now. If it didn&apos;t, <a href={href}>open the email again</a>, or write to <a href={`mailto:${to}`}>{to}</a> yourself.
        </p>
      )}
    </form>
  )
}
