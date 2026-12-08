import { connection } from 'next/server'
import { reasonFrom } from '@/lib/contact'
import { pageMetadata } from '@/lib/meta'
import { PAGES } from '@/lib/nav'
import { contactApi, contactEmail, recaptchaSiteKey } from '@/lib/site'
import { SiteFooter, SiteHeader } from '../site-chrome'
import { ContactForm } from './contact-form'

export const metadata = pageMetadata(
  PAGES.contact,
  'Contact Scraptron: private installs, demos, support and licences',
  'Plan a private install of Scraptron, ask for a demo, support, custom work or a commercial licence, or contribute to the open source project.',
)

/** The contact page. `?reason=install` (or `demo`, `other`) picks the reason. */
export default async function ContactPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection()
  const reason = reasonFrom((await searchParams).reason)
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteHeader current={PAGES.contact} />
      <main id="main" className="page">
        <section className="page-hero">
          <div className="wrap">
            <h1>Talk to us.</h1>
            <p className="lead">A private install for your organization, a demo on real work, or anything else. A few lines are enough.</p>
          </div>
        </section>

        <section className="page-section">
          <div className="wrap contact-grid">
            <div className="form-frame">
              <ContactForm to={contactEmail()} reason={reason} canSend={contactApi() !== ''} recaptcha={contactApi() !== '' ? recaptchaSiteKey() : ''} />
            </div>
            <aside className="contact-aside" aria-label="Good to know">
              <dl className="pairs pairs-one">
                <div className="pair"><dt>Private install or support</dt><dd><p>On your servers, your cloud account, or a network with no internet. Support, custom work and a commercial licence too. <a className="text-link" href={PAGES.enterprise}>See enterprise</a>.</p></dd></div>
                <div className="pair"><dt>A demo</dt><dd><p>A real project, from the manager&apos;s plan to agents on a few machines to review and merge.</p></dd></div>
                <div className="pair"><dt>Something else</dt><dd><p>Questions, ideas, bugs, or helping build the open source project.</p></dd></div>
              </dl>
            </aside>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  )
}
