import type { CSSProperties, ReactNode } from 'react'
import { connection } from 'next/server'
import { CREW, type CrewMember } from '@/lib/crew'
import { PAGES } from '@/lib/nav'
import { DESCRIPTION, siteUrl } from '@/lib/site'
import { CONNECT_APPS, connectCommand } from '@/lib/tools'
import { AppFrame } from './app-frame'
import { LandingClient } from './landing-client'
import { SiteFooter, SiteHeader, TestingNote } from './site-chrome'

const GLYPH: Record<CrewMember['shape'], ReactNode> = {
  cube: <rect x="4" y="4" width="16" height="16" rx="4" />,
  sphere: <circle cx="12" cy="12" r="8.5" />,
  pyramid: <path d="M12 3.5 21 19.5H3Z" strokeLinejoin="round" />,
  hexagon: <path d="M7.5 4h9l4.5 8-4.5 8h-9L3 12Z" />,
}

const CHAPTER_LINKS = [
  ['#hero', 'Start'],
  ['#machines', 'Machines'],
  ['#crew', 'Crew'],
  ['#manager', 'Manager'],
  ['#work', 'Work'],
  ['#review', 'Review'],
  ['#board', 'Board'],
  ['#local', 'Local-first'],
  ['#tools', 'Your tools'],
  ['#yours', 'Security'],
  ['#start', 'Install'],
] as const

/** Rendered on the server for every request; `LandingClient` adds the 3D scene and the demos in the browser. */
export default async function LandingPage() {
  await connection()
  // What search engines read about the product; `<` is escaped so the text can't end the script early.
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Scraptron',
    url: `${siteUrl()}/`,
    description: DESCRIPTION,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'macOS, Linux, Windows',
    image: `${siteUrl()}/og.jpg`,
  }).replace(/</g, '\\u003c')
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <a className="skip" href="#main">Skip to content</a>

      <SiteHeader brandHref="#hero" />

      <div className="stage" id="stage">
        {/* The illustration shows until the 3D scene starts, and stays when WebGL can't. */}
        <img className="stage-still" alt="" src="/orbital-workshop.webp" />
      </div>
      <div className="tip" id="tip" role="status" aria-live="polite" hidden></div>
      <div className="progress" aria-hidden="true"><span id="progress"></span></div>

      <nav className="chapters" aria-label="Chapters" id="chapters">
        {CHAPTER_LINKS.map(([href, label]) => <a key={href} href={href}><span>{label}</span></a>)}
      </nav>

      <main id="main">
        <section className="chapter hero" id="hero" data-enter="">
          <div className="wrap">
            <div className="copy">
              <TestingNote />
              <p className="eyebrow">Local-first · Claude Code, Codex, Gemini CLI or local models</p>
              <h1>Run a company staffed by AI agents, on your own machines.</h1>
              <p className="lead">You set the goal. A manager agent plans it, a crew of Claude Code, Codex, Gemini CLI or local-model agents builds it, each on its own branch or folder, and you review every change before it lands. Code, designs, documents: any project, with or without git.</p>
              <ul className="facts" aria-label="At a glance">
                <li><b>1 line</b><span>to install, database included</span></li>
                <li><b>0</b><span>cloud services needed</span></li>
                <li><b>Mac, Linux, Windows</b><span>server and workers, or host the server</span></li>
              </ul>
              <div className="actions">
                <a className="btn btn-primary" href="#start">Install it</a>
                <a className="btn btn-ghost" href={PAGES.how}>See how it works</a>
              </div>
              <p className="hint"><span className="mouse" aria-hidden="true"></span>Scroll to watch one goal become merged code. Click a robot to say hello.</p>
            </div>
          </div>
        </section>

        <section className="chapter" id="machines">
          <div className="wrap">
            <div className="panel">
              <p className="step">01 · Machines</p>
              <h2>Connect the machines you already have.</h2>
              <p>Any Mac, Linux box or Windows PC runs the server and its own worker, or you host the server and every machine joins as a worker. Other machines join with one install line and a token shown once, and keep a live connection to the server that comes back on its own after sleep or a network change. Agents run where there is room: the project&apos;s preferred machine first, then the least busy. Idle agents are put to sleep to free the machine, and wake on the next message. Share a machine with a friend and cap their turns and hours each month.</p>
              <ul className="machines" aria-label="Machines">
                <li><span className="dot on"></span><b>This Mac</b><span className="muted">macOS · Claude Code, Codex</span><span className="count" data-sessions="4">0 of 4</span></li>
                <li><span className="dot on"></span><b>Linux box</b><span className="muted">Linux · Claude Code</span><span className="count" data-sessions="6">0 of 6</span></li>
                <li><span className="dot on"></span><b>Windows PC</b><span className="muted">Windows · Codex</span><span className="count" data-sessions="2">0 of 2</span></li>
              </ul>
            </div>
          </div>
        </section>

        <section className="chapter" id="crew" data-side="right">
          <div className="wrap">
            <div className="panel">
              <p className="step">02 · Crew</p>
              <h2>Hire a crew and give each agent a desk.</h2>
              <p>Import agents from <code>~/.claude/agents</code> or Codex, make new ones, or start a project from a template (software, design, writing, research, marketing) that hires the right crew. Teams get a room in the 3D office, agents get a desk and a robot. Point at one to find it.</p>
              <div className="roster" id="roster">
                {CREW.map((m) => (
                  <button key={m.id} type="button" className="agent" data-id={m.id} style={{ '--c': m.color } as CSSProperties}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">{GLYPH[m.shape]}</svg>
                    <span><b>{m.name}</b><small>{m.role}</small></span>
                    <em>{m.tool.split(' · ')[0]}</em>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="chapter" id="manager">
          <div className="wrap">
            <div className="panel panel-wide">
              <p className="step">03 · CEO Manager</p>
              <h2>Tell the manager what you want built.</h2>
              <p>It reads your projects, teams and backlog, then proposes a plan: tasks, each with an agent. Nothing starts until you approve. It runs on the tool you pick (Claude Code, Codex or Gemini CLI) with the model you choose from a list, and has Scraptron&apos;s tools only: no files and no shell. Your Product Owner and Scrum Master work the same way.</p>
              <div className="app" id="chat">
                <div className="app-bar"><span className="hex" aria-hidden="true"></span><b>CEO Manager</b><span className="muted">Shop · Claude Code · opus</span></div>
                <div className="messages" id="messages" aria-live="polite"></div>
                <form className="composer" id="composer">
                  <label className="sr" htmlFor="goal">What should the crew build?</label>
                  <input id="goal" name="goal" autoComplete="off" defaultValue="Add sign in with GitHub to the shop" />
                  <button className="btn btn-primary btn-small" type="submit">Send</button>
                </form>
                <div className="chips" aria-label="Try a goal">
                  <button type="button" className="chip" data-goal="Add sign in with GitHub to the shop">Sign in with GitHub</button>
                  <button type="button" className="chip" data-goal="Fix the flaky checkout tests">Flaky tests</button>
                  <button type="button" className="chip" data-goal="Ship a dark theme for the dashboard">Dark theme</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="chapter" id="work" data-side="right">
          <div className="wrap">
            <div className="panel panel-wide">
              <p className="step">04 · Work</p>
              <h2>Agents work in parallel, each on its own branch.</h2>
              <p>Every approved task starts a real Claude Code, Codex or Gemini CLI session in its own worktree. When every machine is busy, the rest wait in the queue and start as room frees up. Agents ask each other for help and keep notes between chats. Open any chat and talk to the agent while it works, by typing or out loud.</p>
              <div className="app">
                <div className="app-bar"><b>Sessions</b><span className="muted" id="running-count">0 running</span></div>
                <ul className="sessions" id="sessions"></ul>
                <pre className="log" id="log" aria-live="off"></pre>
              </div>
            </div>
          </div>
        </section>

        <section className="chapter" id="review">
          <div className="wrap">
            <div className="panel panel-wide">
              <p className="step">05 · Review</p>
              <h2>Review every branch before it lands.</h2>
              <p>A finished task waits in Review with its diff, after a reviewer agent had a look if you want one (it waits for room on a busy machine, and says why when it can&apos;t decide). Accept it and merge its branch into main, or write what should change and send it back to the same chat. A task from a GitHub issue comments on it and closes it.</p>
              <div className="app" id="review-app">
                <div className="app-bar"><b id="review-title"></b><span className="muted" id="review-branch"></span></div>
                <div className="diff" id="diff"></div>
                <div className="review-actions" id="review-actions">
                  <label className="check"><input type="checkbox" id="also-merge" defaultChecked /> Also merge its branch into main</label>
                  <div className="row">
                    <button type="button" className="btn btn-ghost btn-small" id="send-back">Send back</button>
                    <button type="button" className="btn btn-primary btn-small" id="accept">Accept</button>
                  </div>
                </div>
                <form className="note" id="note" hidden>
                  <label htmlFor="note-text">What should change?</label>
                  <textarea id="note-text" rows={2} defaultValue="Show a spinner while GitHub answers." />
                  <div className="row"><button type="button" className="btn btn-ghost btn-small" id="note-cancel">Cancel</button><button type="submit" className="btn btn-primary btn-small">Send back to the agent</button></div>
                </form>
                <p className="outcome" id="outcome" role="status" hidden></p>
              </div>
            </div>
          </div>
        </section>

        <section className="chapter" id="board" data-side="right">
          <div className="wrap">
            <div className="panel panel-wide">
              <p className="step">06 · Board</p>
              <h2>Plan like a real team: backlog, stories, sprints.</h2>
              <p>Import your GitHub issues. The Product Owner turns them into user stories with what &quot;done&quot; means; the Scrum Master proposes sprints, writes the daily stand-up, and when a sprint closes runs a retrospective with the agents who worked on it. Drag cards across the Kanban board; work-in-progress limits keep the crew focused. Try it:</p>
              <div className="app" id="kanban-app">
                <div className="app-bar">
                  <b>Shop</b><span className="muted" id="board-count"></span>
                </div>
                <div className="board-tools">
                  <button type="button" className="chip" id="import-issues">Import GitHub issues</button>
                  <button type="button" className="chip" id="make-stories" disabled>Ask the Product Owner</button>
                </div>
                <div className="kanban" id="kanban" aria-label="Board" role="group"></div>
                <p className="board-note" id="board-note" role="status">Drag a card, or pick it and press a column&apos;s name.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="chapter" id="local">
          <div className="wrap">
            <div className="panel panel-wide">
              <p className="step">07 · Local-first</p>
              <h2>Nothing has to leave your machines.</h2>
              <p>Pick where each agent&apos;s model runs, what a project holds, and which notifications pop up on your own computers. Data stays in a database Scraptron runs for you; a daily backup puts all of it in one file, and <code>scraptron restore</code> brings it back.</p>
              <div className="app local-app">
                <div className="pick" role="radiogroup" aria-labelledby="model-label">
                  <p id="model-label" className="pick-label">The agent&apos;s model runs on</p>
                  <label><input type="radio" name="model" value="claude" defaultChecked /> Claude Code account</label>
                  <label><input type="radio" name="model" value="codex" /> Codex account</label>
                  <label><input type="radio" name="model" value="gemini" /> Gemini CLI account</label>
                  <label><input type="radio" name="model" value="ollama" /> Ollama or LM Studio on the worker</label>
                  <p className="pick-out" id="model-out" aria-live="polite"></p>
                </div>
                <div className="pick" role="radiogroup" aria-labelledby="kind-label">
                  <p id="kind-label" className="pick-label">The project holds</p>
                  <label><input type="radio" name="kind" value="git" defaultChecked /> A git repository</label>
                  <label><input type="radio" name="kind" value="folder" /> A folder on your machine</label>
                  <label><input type="radio" name="kind" value="scratch" /> No files at all</label>
                  <p className="pick-out" id="kind-out" aria-live="polite"></p>
                </div>
                <div className="notify-demo">
                  <button type="button" className="btn btn-ghost btn-small" id="notify-try">Show what a question looks like</button>
                  <div className="toast" id="toast" role="status" hidden><span className="hex" aria-hidden="true"></span><div><b>Ada needs your choice</b><span>Postgres or SQLite for the order history?</span></div></div>
                </div>
              </div>
              <ul className="mini" aria-label="Also included">
                <li>Health page and error reports for admins</li>
                <li>Usage per day, project, agent and machine</li>
                <li>First-steps checklist for a new account</li>
                <li>Phone layout, with a swipeable board</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="chapter" id="tools" data-side="right">
          <div className="wrap">
            <div className="panel panel-wide">
              <p className="step">08 · Your tools</p>
              <h2>Bring your own tools, and take Scraptron into your apps.</h2>
              <p>Give agents your MCP servers and skills, kept once with their keys encrypted. And let your own agent apps use Scraptron as you: see the board, add work, ask the manager.</p>
              <div className="app" id="connect-app">
                <div className="app-bar"><b>Connect an app</b><span className="muted">with an access token</span></div>
                <div className="chips connect-apps" role="group" aria-label="Your app">
                  {CONNECT_APPS.map((a, i) => (
                    <button key={a.id} type="button" className="chip" data-app={a.id} aria-pressed={i === 0}>{a.name}</button>
                  ))}
                </div>
                <div className="code connect-code">
                  <pre id="connect-cmd"><span className="c">$</span> {connectCommand(CONNECT_APPS[0]!.id)}</pre>
                  <button type="button" className="btn btn-ghost btn-small copy-btn" data-copy="connect-cmd">Copy</button>
                </div>
                <p className="pick-out connect-out" id="connect-out" aria-live="polite">{CONNECT_APPS[0]!.how}</p>
                <p className="connect-note">Make a <b>Read only</b> or <b>Read and write</b> token in Security; the app&apos;s settings name its file, never the token. <a className="text-link" href="/tools">More about your tools</a></p>
              </div>
            </div>
          </div>
        </section>

        <section className="chapter" id="yours">
          <div className="wrap">
            <div className="panel">
              <p className="step">09 · Security</p>
              <h2>Your code and keys stay on your machines.</h2>
              <ul className="points">
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" /></svg><div><b>Agents get only what they need.</b><span>They never inherit the server&apos;s environment and, on macOS, can&apos;t read its secrets.</span></div></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M17 6l3 3" /></svg><div><b>Tokens never touch a command line.</b><span>Not in a URL or a log either. Only hashes are stored: SHA-256 for tokens, Argon2id for passwords. Access tokens for your own apps are read only or read and write, and you revoke them any time.</span></div></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z" /><circle cx="12" cy="12" r="2.5" /></svg><div><b>Agent output is treated as untrusted.</b><span>It renders as text, never as HTML, and images from the web load only after you click.</span></div></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 7M21 20c0-2.6-1.6-4.8-4-5.6" /></svg><div><b>Invite people with roles.</b><span>Viewer, editor or manager per project, or your whole workspace. Share a machine and limit the tools, modes and monthly hours its agents get.</span></div></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg><div><b>Two-factor sign-in, and a database that listens only here.</b><span>Scraptron&apos;s own Postgres answers on 127.0.0.1 with a password only you can read, and agents can&apos;t reach it.</span></div></li>
              </ul>
            </div>
          </div>
        </section>

        <section className="chapter" id="start" data-side="right">
          <div className="wrap">
            <div className="panel">
              <p className="step">10 · Install</p>
              <h2>Start your company tonight, in one line.</h2>
              <p>The installer downloads one file (server, web app and this machine&apos;s worker), installs Postgres if the machine has none, and starts it. Agents also need Claude Code, Codex or Gemini CLI (or a local model in Ollama or LM Studio) and git; the first-steps checklist walks you through.</p>
              <div className="os-tabs" role="tablist" aria-label="Your system">
                <button type="button" role="tab" id="tab-unix" aria-selected="true" aria-controls="install-unix">macOS and Linux</button>
                <button type="button" role="tab" id="tab-win" aria-selected="false" aria-controls="install-win">Windows</button>
                <button type="button" role="tab" id="tab-src" aria-selected="false" aria-controls="install-src">From the source</button>
              </div>
              <div className="code" id="install-unix" role="tabpanel" aria-labelledby="tab-unix">
                <pre id="install"><span className="c">$</span> curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh</pre>
                <button type="button" className="btn btn-ghost btn-small copy-btn" data-copy="install">Copy</button>
              </div>
              <div className="code" id="install-win" role="tabpanel" aria-labelledby="tab-win" hidden>
                <pre id="install-ps"><span className="c">&gt;</span> irm https://github.com/bitcko/Scraptron/releases/latest/download/install.ps1 | iex</pre>
                <button type="button" className="btn btn-ghost btn-small copy-btn" data-copy="install-ps">Copy</button>
              </div>
              <div className="code" id="install-src" role="tabpanel" aria-labelledby="tab-src" hidden>
                <pre id="install-dev">
                  <span className="c">$</span>{' cp .env.example .env\n'}
                  <span className="c">$</span>{' (cd web && npm ci)\n'}
                  <span className="c">$</span>{' make dev'}
                </pre>
                <button type="button" className="btn btn-ghost btn-small copy-btn" data-copy="install-dev">Copy</button>
              </div>
              <p>Then open <code>localhost:4780</code> and create the owner account. For your organization&apos;s network, see <a href={PAGES.enterprise}>enterprise</a>.</p>
              <div className="actions">
                <a className="btn btn-primary" href={`${PAGES.contact}?reason=demo`}>Ask for a demo</a>
                <a className="btn btn-ghost" href="#hero">Watch it again</a>
              </div>
            </div>
          </div>
        </section>

        <section className="product" id="product" aria-labelledby="product-title">
          <div className="wrap">
            <p className="eyebrow">Inside the app</p>
            <h2 id="product-title">One place for every agent, plan and change.</h2>
            <p className="lead">The web app runs on your server and opens in any browser. This is what you see once your agents are at work.</p>
            <AppFrame />
          </div>
        </section>
      </main>

      <SiteFooter />

      <LandingClient />
    </>
  )
}
