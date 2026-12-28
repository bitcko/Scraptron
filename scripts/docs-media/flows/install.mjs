// The install flow: the one-line install, the owner account, a first agent and project, a chat that
// changes a file, and merging it. Takes `new-project` and `chat-diff`.
//
// It needs a fresh server started by the real installer, with its output captured as JSON lines
// ({ t, line }) in <dir>/out.jsonl (see HANDOFF for how). The terminal part replays that output;
// the home folder and port in it are shown as a person's would be (/Users/you, 4780).
import fs from 'node:fs'
import path from 'node:path'

const REPO_NOTE = 'tip-calculator'

export default async ({ tab, rec, api, until, shot, log, sleep, base, dir, here, keepCookie }) => {
  const port = new URL(base).port
  const home = path.join(dir, 'home')
  const plain = (s) => s.replace(/\u001b\[[0-9;]*m/g, '').replaceAll(home, '/Users/you').replaceAll(`:${port}`, ':4780')
  const captured = fs.readFileSync(path.join(dir, 'out.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const steps = [{ title: 'Terminal' }, { cmd: 'curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh', perKey: 24 }]
  let last = 0
  for (const c of captured) {
    // Log lines from the server: just the message, without the timestamp and level noise.
    const line = plain(c.line).replace(/^\S+Z\s+INFO\s+\S+:\s*/, '')
    steps.push({ out: line, wait: Math.min(900, Math.max(80, (c.t - last) * 1000)) })
    last = c.t
  }
  steps.push({ pause: 1800 })

  // A git repository for the first project, as a person would already have.
  const repo = path.join(dir, 'repos', REPO_NOTE)
  if (!fs.existsSync(path.join(repo, '.git'))) {
    fs.mkdirSync(repo, { recursive: true })
    fs.writeFileSync(path.join(repo, 'index.html'), '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Tip calculator</title></head>\n<body>\n</body>\n</html>\n')
    const { execFileSync } = await import('node:child_process')
    const env = { ...process.env, GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.com', GIT_COMMITTER_NAME: 'Demo', GIT_COMMITTER_EMAIL: 'demo@example.com' }
    for (const a of [['init', '-q', '-b', 'main'], ['add', '.'], ['commit', '-q', '-m', 'Start']]) execFileSync('git', a, { cwd: repo, env })
  }

  await tab.goto(`file://${path.join(here, 'terminal.html')}`, 800)
  await rec.start()
  await tab.caption('One line installs Scraptron and starts it, with a database of its own.')
  await tab.eval(`play(${JSON.stringify(steps)})`)

  await tab.goto(base + '/', 2500)
  await tab.caption('Open it in your browser and create the owner account.')
  await tab.click('Your name')
  await tab.type('Alex Kim', { perKey: 50 })
  await tab.click('Email')
  await tab.type('alex@example.com', { perKey: 35 })
  await tab.click('css:input[type=password]')
  await tab.type('a long password', { perKey: 25 })
  await tab.click('Password again')
  await tab.type('a long password', { perKey: 25 })
  await tab.click('Create account')
  await sleep(3000)
  await keepCookie()

  await tab.caption('First steps walks you through the rest. This machine is already connected.')
  await sleep(3500)
  await tab.click('New agent')
  await sleep(1500)
  await tab.caption('Make an agent: a name, a role, and the tool it runs on.')
  if (!(await tab.eval('!!document.querySelector("[role=dialog]")'))) await tab.click('New agent')
  await sleep(1000)
  await tab.click('css:[role=dialog] input[placeholder="backend-dev"]')
  await tab.type('fay', { perKey: 60 })
  await tab.click('css:[role=dialog] input[placeholder="Sara"]')
  await tab.type('Fay', { perKey: 60 })
  await tab.click('css:[role=dialog] input[placeholder="Backend Developer"]')
  await tab.type('Frontend developer', { perKey: 35 })
  // New agents start in Accept edits, so they may edit files already: only git is switched on.
  await tab.caption('It may edit files already. Let it use git on its own branch too.')
  await sleep(1200)
  await tab.click('label:Git and GitHub')
  await sleep(800)
  await tab.click('css:[role=dialog] button[type=submit]')
  await sleep(2500)

  await tab.goto(base + '/projects', 2500)
  await tab.caption('Make a project from a git repository on this computer.')
  await tab.click('New project')
  await sleep(800)
  await tab.click('css:[role=dialog] input[placeholder="MyApp"]')
  await tab.type('Tip calculator', { perKey: 40 })
  await tab.click('css:[role=dialog] textarea')
  await tab.type('A page that adds a tip to a bill.', { perKey: 25 })
  await tab.click('css:[role=dialog] input[placeholder^="~/Documents"]')
  await tab.type(repo, { perKey: 8 })
  await tab.click('Check')
  await sleep(2500)
  // Its answer comes under the field, below the dialog's fold.
  await tab.scrollTo('Found on', 'center')
  await shot('new-project')
  await tab.click('Create')
  await sleep(3000)

  const agents = await api('GET', '/agents')
  const fay = agents.find((a) => a.name === 'fay')
  const project = (await api('GET', '/projects')).find((p) => p.name === 'Tip calculator')
  await tab.goto(`${base}/?agent=${fay.id}&project=${project.id}`, 3000)
  await tab.caption('Chat with the agent. It works in a git branch of its own.')
  await tab.click('css:textarea[placeholder="Message Fay…"]')
  await tab.type('Add a heading and a bill amount field to index.html, then commit it.', { perKey: 22 })
  await tab.key('Enter')
  await sleep(4000)

  rec.pause()
  log('waiting for the chat')
  await until(async () => {
    const ss = (await api('GET', '/sessions')).filter((s) => s.agent_id === fay.id)
    return ss.length && ss[0].status === 'idle' && (await api('GET', `/sessions/${ss[0].id}`)).messages?.length > 2
  }, 10, 'the first chat')
  await sleep(2000)
  rec.resume()
  await tab.caption('It tells you what it did.')
  await sleep(3500)
  await tab.click('Changes')
  await sleep(2500)
  await tab.caption('See the changes on its branch, then merge them into main.')
  await sleep(2500)
  await shot('chat-diff')
  await tab.click('Merge into main')
  await sleep(1200)
  await tab.click('Merge into main') // the confirm dialog's button (dialogs are searched first)
  await sleep(3000)
  await tab.caption('That is it: your first agent\'s work is in main.')
  await sleep(3500)
  void project
  rec.posterAt = 3
}
