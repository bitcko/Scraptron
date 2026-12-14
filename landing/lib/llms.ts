import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DOC_META, DOC_SECTIONS, docHref } from './docs/pages'
import { PUBLIC_PAGES } from './seo'
import { DESCRIPTION, REPO_URL } from './site'

/**
 * `/llms.txt` and `/llms-full.txt` (https://llmstxt.org): what AI assistants and agent search read to learn what
 * Scraptron is and where its pages are, as plain Markdown instead of a page full of markup and scripts. They are
 * made from the same lists as the sitemap (`PUBLIC_PAGES`, `DOC_SECTIONS`), so a new page shows up here too.
 */

const INTRO = [
  'Scraptron is open source (the server and web app under AGPL-3.0, the worker, agent tools and installers under Apache-2.0) and self-hosted: one binary, `scraptron`, runs the server, the web app and a worker on your own machine, and more machines join as workers. Each agent is a real Claude Code, Codex, Gemini CLI or Antigravity CLI session in its own git worktree, on its own branch.',
  'You manage projects, teams, agents and tasks in the web app, talk to a CEO Manager agent that proposes plans for your approval, plan stories and sprints on a Kanban board, watch the agents in a 3D office, and review and merge their branches. Nothing an agent proposes starts until you approve it.',
  'Install on macOS or Linux: `curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh`. On Windows, in PowerShell: `irm https://github.com/bitcko/Scraptron/releases/latest/download/install.ps1 | iex`.',
]

const link = (site: string, path: string, name: string, description: string) =>
  `- [${name}](${site}${path === '/' ? '/' : path}): ${description}`

/** The short index: what Scraptron is, then every public page and docs page with one line each. */
export function llmsTxt(site: string): string {
  const sitePages = PUBLIC_PAGES.filter((p) => p.kind === 'site')
  const out = ['# Scraptron', '', `> ${DESCRIPTION}`, '', ...INTRO.flatMap((p) => [p, '']), '## Site', '']
  for (const p of sitePages) out.push(link(site, p.path, p.name, p.description))
  for (const s of DOC_SECTIONS) {
    out.push('', `## Docs: ${s.title}`, '')
    for (const slug of s.pages) {
      const m = DOC_META[slug]!
      out.push(link(site, docHref(slug), m.name, m.description))
    }
  }
  out.push(
    '',
    '## Optional',
    '',
    `- [All docs in one file](${site}/llms-full.txt): every docs page above, in reading order, as Markdown.`,
    `- [Source code](${REPO_URL}): the Rust server and worker, the React web app and this site, with issues and releases.`,
  )
  return out.join('\n') + '\n'
}

/**
 * A docs page's Markdown as a reader of plain text needs it: site links made absolute, and a screenshot line
 * (`::shot name | what it shows`) turned into what it shows.
 */
export function docForLlms(md: string, site: string): string {
  return md
    .replace(/^::(?:shot|video)\s+\S+\s*\|\s*(.*)$/gm, (_, alt: string) => `*(Screenshot: ${alt.trim()})*`)
    .replace(/\]\(\/(?!\/)/g, `](${site}/`)
    .trim()
}

/** Every docs page in reading order, each under its address, as one Markdown file. */
export function llmsFullTxt(site: string, root = process.cwd()): string {
  const out = ['# Scraptron docs', '', `> ${DESCRIPTION}`, '', ...INTRO.flatMap((p) => [p, ''])]
  for (const s of DOC_SECTIONS) {
    for (const slug of s.pages) {
      const md = readFileSync(join(/* turbopackIgnore: true */ root, 'content', 'docs', `${slug}.md`), 'utf8')
      out.push('---', '', `Source: ${site}${docHref(slug)}`, '', docForLlms(md, site), '')
    }
  }
  return out.join('\n')
}

/** Served as UTF-8 text: the docs use curly quotes and arrows. */
export const textResponse = (body: string) => new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
