// The manager flow: a goal → the CEO Manager's plan → approve → the agents work in the office → the
// reviewer agent's verdict → accept and merge. Real agents. Takes the `manager-plan` screenshot.
const GOAL = 'Add a currency picker ($, €, £) next to the bill field, and show the totals in that currency. Keep it to one small task for Fay.'

export default async ({ tab, rec, api, until, seed, shot, log, sleep }) => {
  const before = new Set((await api('GET', '/plans')).map((p) => p.id))
  const tasksBefore = new Set((await api('GET', `/tasks?project_id=${seed.tip}`)).map((t) => t.id))
  await tab.goto(`/?agent=${(await api('GET', '/manager')).agent_id}`, 3000)
  await rec.start()
  await tab.caption('Tell the CEO Manager what you want built.')
  await tab.click('label:Message')
  await tab.type(GOAL, { perKey: 22 })
  await sleep(500)
  await tab.click('Send')
  await sleep(2500)

  rec.pause()
  log('waiting for the plan')
  await until(async () => (await api('GET', '/plans')).find((p) => !before.has(p.id) && p.status === 'pending'), 8, 'the plan')
  await sleep(4000)
  await tab.goto('/ceo', 3500)
  rec.resume()
  await tab.caption('It plans the work and picks an agent for each task. Nothing runs until you approve.')
  await tab.scrollTo('Approve and start', 'center')
  await sleep(3500)
  await shot('manager-plan')
  await tab.click('Approve and start')
  await tab.caption('Approve, and each agent starts on its own git branch.')
  await sleep(2500)

  await tab.goto('/office', 6000)
  await tab.caption('Watch them work in the office.')
  await sleep(6000)

  rec.pause()
  log('waiting for the work and the review')
  const tasks = await until(async () => {
    const ts = (await api('GET', `/tasks?project_id=${seed.tip}`)).filter((t) => !tasksBefore.has(t.id) && t.kind !== 'subtask' && !['proposed', 'rejected'].includes(t.status))
    return ts.length && ts.every((t) => t.status === 'review' && t.review_verdict) ? ts : null
  }, 25, 'the review')
  const task = tasks[0]
  await tab.goto(`/projects/${seed.tip}?tab=board`, 3500)
  await tab.scrollTo('Import from GitHub', 'start')
  await sleep(1000)
  rec.resume()
  await tab.caption('Rae, the reviewer agent, looks at the work first.')
  await sleep(1500)
  await tab.click('card:' + task.title)
  await sleep(2500)
  await tab.scrollTo('Done? Your review', 'start')
  await sleep(2500)
  await tab.caption('You have the last word: accept it and merge it into main.')
  await tab.click('Also merge its branch into main').catch(() => log('no merge checkbox'))
  await sleep(700)
  await tab.click('Accept')
  await sleep(3500)
  await tab.key('Escape')
  await sleep(1500)
  await tab.caption('From a goal to merged code, with you in charge.')
  await sleep(3500)
  rec.posterAt = 9
}
