import { connection } from 'next/server'
import { HOW_PARTS } from '@/lib/details'
import { pageMetadata } from '@/lib/meta'
import { PAGES } from '@/lib/nav'
import { CopyCode } from '../copy-code'
import { sectionId } from '../detail-page'
import { Closing, SiteFooter, SiteHeader } from '../site-chrome'
import { FlowExplorer } from './flow-explorer'
import { QueueChart } from './queue-chart'

export const metadata = pageMetadata(
  PAGES.how,
  'How Scraptron works: the flow, the board and your tools',
  'Step through how a goal becomes merged work, plan it on a Kanban board with stories and sprints, and bring your own MCP servers, skills and agent apps.',
)

/** The three parts of the page, in order, for the index under the title. */
const PARTS = [
  { id: 'flow', label: 'The flow' },
  { id: 'board', label: 'Board and planning' },
  { id: 'tools', label: 'Your tools' },
] as const

/**
 * One page for how Scraptron works: the flow to click through (with the queue folded away), then the board and
 * your tools as short cards. `/board` and `/tools` redirect to their sections here. Rendered on the server.
 */
export default async function HowItWorksPage() {
  await connection()
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteHeader current={PAGES.how} />
      <main id="main" className="page">
        <header className="page-hero">
          <div className="wrap">
            <h1>How Scraptron works.</h1>
            <p className="lead">You set a goal, approve a plan and review the work. In between, agents work on your own machines, each on a branch of its own.</p>
            <nav className="how-index" aria-label="On this page">
              {PARTS.map((p, i) => (
                <a key={p.id} href={`#${p.id}`}><span aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>{p.label}</a>
              ))}
            </nav>
          </div>
        </header>

        <section id="flow" className="wrap how-part" aria-labelledby="flow-title">
          <div className="how-part-head">
            <p className="step">01 · The flow</p>
            <h2 id="flow-title">From a goal to merged work.</h2>
            <p className="manual-intro">Click a step to see what happens there, or play the whole flow.</p>
          </div>
          <FlowExplorer />
          <details className="how-more">
            <summary>When your machines are busy</summary>
            <p className="manual-intro">Approved tasks start while your machines have room, and the rest wait their turn. Try more machines or more work. Each task here runs two to five steps, then spends one in review.</p>
            <QueueChart />
          </details>
        </section>

        {HOW_PARTS.map((part, n) => {
          const id = part.path.split('#')[1]!
          return (
            <section key={id} id={id} className="wrap how-part" aria-labelledby={`${id}-title`}>
              <div className="how-part-head">
                <p className="step">{String(n + 2).padStart(2, '0')} · {part.eyebrow}</p>
                <h2 id={`${id}-title`}>{part.title}</h2>
                <p className="manual-intro">{part.lead}</p>
              </div>
              {part.sections.map((s) => (
                <div key={s.title} className="how-group" id={sectionId(s.title)}>
                  <h3>{s.title}</h3>
                  {s.intro && <p className="how-group-intro">{s.intro}</p>}
                  <ul className="feature-grid">
                    {s.items.map((it) => (
                      <li key={it.title} className="feature">
                        <h4>{it.title}</h4>
                        <p>{it.text}</p>
                        {it.code && <CopyCode code={it.code} />}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )
        })}

        <Closing title="Want to see it on real work?" text="Scraptron is in early access. Ask for a demo, plan a private install for your team, or help build it." />
      </main>
      <SiteFooter />
    </>
  )
}
