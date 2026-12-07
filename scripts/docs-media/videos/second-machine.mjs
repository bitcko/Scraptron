// Video 4 (about 90 s): let machines connect, add a machine, it comes online, share it with limits,
// and an agent runs there. Also takes `add-machine` and `share-machine`.
//
// The "other computer" is a second `scraptron worker` on this one, in its own folder: the video
// says so. The listener stays on 127.0.0.1, so nothing is opened to the network.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const NAME = 'Office iMac'

export default async ({ tab, rec, api, until, seed, shot, log, sleep, base, dir }) => {
  await tab.goto('/workers', 3000)
  await rec.start()
  await tab.caption('Any Mac, Linux machine or Windows PC can run agents for you.')
  await sleep(2500)
  const net = await api('GET', '/workers/network')
  if (!net.enabled) {
    await tab.caption('First let other machines connect. (Here on this computer\'s own address.)')
    await tab.click('css:main input')
    await tab.eval('document.activeElement.select()')
    await tab.type('127.0.0.1:4781', { perKey: 40 })
    await tab.click('Turn on')
    await sleep(2500)
  }

  await tab.caption('Add a machine: a name, and how many agents it may run at once.')
  await tab.click('Add a machine')
  await sleep(800)
  await tab.click('css:[role=dialog] input')
  await tab.eval('document.activeElement.select()')
  await tab.type(NAME, { perKey: 45 })
  await tab.click('css:[role=dialog] button[type=submit]')
  await sleep(2500)
  await tab.caption('It shows the line to run on that machine. The token in it is shown once.')
  await sleep(3000)
  await shot('add-machine')

  // "That machine": a second worker on this computer, in its own folder, with a fresh token.
  rec.pause()
  const worker = (await api('GET', '/workers')).find((w) => w.name === NAME)
  const { token } = await api('POST', `/workers/${worker.id}/token`, {})
  const home = path.join(dir, 'office')
  fs.mkdirSync(home, { recursive: true })
  const out = fs.openSync(path.join(home, 'worker.log'), 'a')
  const p = spawn(path.resolve('target/debug/scraptron'), ['worker', '--server', base, '--workspaces', path.join(home, 'workspaces')], {
    env: { ...process.env, SCRAPTRON_WORKER_TOKEN: token, SCRAPTRON_HOME: home },
    stdio: ['ignore', out, out],
    detached: true,
  })
  p.unref()
  fs.writeFileSync(path.join(home, 'pid'), String(p.pid))
  await tab.key('Escape')
  await until(async () => (await api('GET', '/workers')).find((w) => w.id === worker.id && w.online), 2, 'the machine online')
  await sleep(4000)
  await tab.goto('/workers', 3000)
  await tab.scrollTo(NAME, 'center')
  rec.resume()
  await tab.caption('In a few seconds it shows Online, with the tools it found there.')
  await sleep(4000)

  await tab.caption('Share it with someone, with limits: tools, modes, projects and hours a month.')
  await tab.click(`label:Share ${NAME}`)
  await sleep(1200)
  await tab.click('Share with someone')
  await sleep(1200)
  await tab.click('css:[role=dialog] input[type=email]')
  await tab.type('sam@example.com', { perKey: 35 })
  await tab.click('Most hours a month')
  await tab.type('20', { perKey: 80 })
  await tab.click('Only these projects')
  await sleep(600)
  await tab.click('Tip calculator').catch(() => log('no project list'))
  await sleep(800)
  await shot('share-machine')
  await tab.click('Make invite link')
  await sleep(2000)
  await tab.caption('They get a link. Agents run there with your sign-ins, but they never see your tokens.')
  await sleep(3500)
  await sleep(2500)
  await tab.key('Escape')
  await sleep(1000)

  await tab.caption('Make it a project\'s preferred machine, and that project\'s chats run there.')
  await api('PATCH', `/projects/${seed.tip}`, { preferred_worker_id: worker.id })
  await tab.goto(`/agents/${seed.bo}`, 3000)
  await tab.click('label:New chat')
  await sleep(1200)
  await tab.click('css:textarea[placeholder="Message Bo…"]')
  await tab.type('Which folder are you working in? Answer in one line.', { perKey: 25 })
  await tab.key('Enter')
  await sleep(3000)
  rec.pause()
  await until(async () => {
    const ss = (await api('GET', '/sessions')).filter((s) => s.agent_id === seed.bo)
    return ss[0]?.status === 'idle' && ss[0]?.worker_name === NAME
  }, 6, 'the chat on the new machine')
  await sleep(1500)
  rec.resume()
  await tab.caption(`The chat's footer says where it runs: ${NAME}.`)
  await sleep(5000)
  await api('PATCH', `/projects/${seed.tip}`, { preferred_worker_id: null })
  rec.posterAt = 6
}
