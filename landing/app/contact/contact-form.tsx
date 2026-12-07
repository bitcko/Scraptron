'use client'

import { useId, useState, type FormEvent } from 'react'
import { LIMITS, REASONS, contactBody, contactSubject, mailtoHref, validateContact, type ContactErrors, type ContactForm as Form, type Reason } from '@/lib/contact'

/** What the message box suggests writing, by reason. */
const PLACEHOLDER: Record<Reason, string> = {
  install: 'What your team builds, where it would run (your servers, your cloud, no internet), and what help you need.',
  demo: 'What you would like to see, and what your team works on.',
  other: 'A question, an idea, a bug, or how you would like to help.',
}

/**
 * The contact form. Nothing is sent from this site: a valid form opens the visitor's own email app with the
 * message filled in (`to`, from `SCRAPTRON_CONTACT_EMAIL`). With no address set, it says so and shows the
 * message ready to copy, so nothing the visitor wrote is lost.
 */
export function ContactForm({ to, reason }: { to: string; reason: Reason }) {
  const [form, setForm] = useState<Form>({ name: '', email: '', organization: '', reason, message: '' })
  const [errors, setErrors] = useState<ContactErrors>({})
  const [href, setHref] = useState('')
  const ids = useId()
  const id = (k: string) => `${ids}-${k}`

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }))
    setHref('')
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
    if (!to) return setHref('none')
    const link = mailtoHref(to, form)
    setHref(link)
    window.location.href = link
  }

  const err = (k: keyof Form) =>
    errors[k] ? <p className="field-error" id={id(`${k}-error`)}>{errors[k]}</p> : null
  const described = (k: keyof Form, hint?: string) =>
    [errors[k] ? id(`${k}-error`) : '', hint ?? ''].filter(Boolean).join(' ') || undefined

  return (
    <form className="contact-form" noValidate onSubmit={submit}>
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
        <button type="submit" className="btn btn-primary">{to ? 'Write the email' : 'Check my message'}</button>
        <p className="muted contact-how">
          {to
            ? 'This opens your own email app with your message filled in. Nothing is sent until you send it there.'
            : 'Email isn’t set up on this site yet.'}
        </p>
      </div>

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
