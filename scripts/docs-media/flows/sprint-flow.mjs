// The sprint flow: a feature → the Product Owner's stories → the Scrum Master's sprint with assignees
// → three agents build it → the reviewer agent → accept and merge → close → retrospective. Real
// agents (about 40 min). Takes `po-stories`, `sprint-card` and `review-verdict`.
// Something the demo board doesn't have yet: the Product Owner asks before it writes a story twice.
const FEATURE =
  'Let people copy the result as a short text to share (bill, tip and total), and clear the form with one button. Two small stories, no more than 3 points each. These are new: nothing in the backlog covers them.'

export default async ({ tab, rec, api, until, seed, shot, log, sleep }) => {
  const project = `/projects/${seed.tip}`
  // The project page opens on Chats; its board, and the Product Owner, sprints and retrospectives on Planning, are tabs.
  const planning = `${project}?tab=plan`
  const plansBefore = new Set((await api('GET', '/plans')).map((p) => p.id))
  const sprintsBefore = new Set((await api('GET', `${project}/sprints`)).map((s) => s.id))

  await tab.goto(planning, 3500)
  await tab.scrollTo('Product Owner', 'start')
  await rec.start()
  await tab.caption('Describe a feature to the Product Owner.')
  await sleep(1000)
  await tab.click('Describe a feature')
  await sleep(1200)
  // An earlier run's chat may be open.
  await tab.click('New chat').catch(() => {})
  await sleep(800)
  await tab.click('css:textarea[placeholder="Message Product Owner…"]')
  await tab.type(FEATURE, { perKey: 18 })
  await tab.key('Enter')
  await sleep(3000)

  rec.pause()
  log('waiting for stories')
  const asked = await until(async () => {
    if ((await api('GET', '/plans')).some((p) => !plansBefore.has(p.id) && p.kind === 'stories' && p.status === 'pending')) return 'stories'
    // A finished turn without stories is a question back: waiting longer won't bring any.
    const po = (await api('GET', '/product-owner')).agent_id
    const chat = (await api('GET', `/sessions/history?project_id=${seed.tip}`)).items.find((c) => c.agent_id === po)
    return chat && ['idle', 'failed'].includes(chat.status) && Date.now() - Date.parse(chat.updated_at) > 8000 ? 'nothing' : null
  }, 20, 'the stories')
  if (asked !== 'stories') throw new Error('the Product Owner asked a question instead of writing stories: see its chat')
  await sleep(3000)
  await tab.goto(planning, 3500)
  await tab.scrollTo('Product Owner', 'start')
  rec.resume()
  await tab.caption('It writes user stories, with what "done" means and subtasks for your agents.')
  await sleep(4500)
  await shot('po-stories')
  await tab.click('to the backlog')
  await tab.caption('Add them to the backlog. Nothing starts yet.')
  await sleep(2500)

  await tab.scrollTo('Scrum Master', 'start')
  await tab.caption('The Scrum Master plans a sprint from the backlog, sized to your team.')
  await tab.click('Plan a sprint')
  await sleep(1200)
  await tab.click('css:textarea[placeholder="Message Scrum Master…"]')
  await tab.type('Plan a one-week sprint with the new stories, and pick an agent for each.', { perKey: 18 })
  await tab.key('Enter')
  await sleep(3000)

  rec.pause()
  log('waiting for the sprint')
  const sprint = await until(async () => (await api('GET', `${project}/sprints`)).find((s) => !sprintsBefore.has(s.id) && s.status === 'proposed'), 20, 'the sprint')
  await sleep(3000)
  await tab.goto(planning, 3500)
  await tab.scrollTo('Scrum Master', 'start')
  rec.resume()
  await tab.caption('Each item has an agent. Start the sprint when it looks right.')
  await sleep(4000)
  await tab.click('Start the sprint with')
  await sleep(3000)

  // Starting a sprint moves its items to To do; you start them from the board. One card is dragged
  // to Queued on camera, the rest through the same move (each starts when its agent has room and
  // what it waits for is done).
  const started = (await api('GET', `${project}/sprints`)).find((s) => s.id === sprint.id)
  const inSprint = new Set(started.task_ids)
  const leaves = (await api('GET', `/tasks?project_id=${seed.tip}`))
    .filter((t) => (inSprint.has(t.id) || inSprint.has(t.parent_id)) && t.children === 0 && t.status === 'approved')
    .sort((x, y) => x.waiting_for.length - y.waiting_for.length)
  await tab.caption('Queue the sprint on the board. Each item starts when its agent has room.')
  await tab.goto(`${project}?tab=board`, 3500)
  await tab.scrollTo('Import from GitHub', 'start')
  await sleep(1500)
  const lead = leaves.find((t) => !t.waiting_for.length)
  if (lead) {
    // A sprint fills To do with a long column: search for the first card so it and Queued are both on screen.
    await tab.click('label:Search cards')
    await tab.type(lead.title.split(' ').slice(0, 4).join(' '), { perKey: 30 })
    await sleep(1200)
    await tab.drag('card:' + lead.title, 'css:section[aria-label="Queued"]').catch((e) => log(`drag: ${e.message}`))
    await sleep(1200)
    await tab.click('label:Clear search').catch((e) => log(`clear search: ${e.message}`))
  }
  for (const t of [...leaves].reverse()) if (t.id !== lead?.id) await api('POST', `/tasks/${t.id}/move`, { status: 'queued' })
  // Everything else waits for the lead: if the drag missed, queue it the same way, or the sprint never starts.
  if (lead && (await api('GET', `/tasks/${lead.id}`)).status === 'approved') {
    log('the drag missed; queueing the first item through the API')
    await api('POST', `/tasks/${lead.id}/move`, { status: 'queued' })
  }
  await sleep(2500)
  await tab.caption('Bo, Fay and Dee build it, each on a branch of their own.')
  await sleep(4000)

  rec.pause()
  log('waiting for work to start')
  await sleep(30000)
  await tab.goto(planning, 3500)
  // The page fits: scrolling would only push the sidebar up.
  await tab.waitFor('Close sprint')
  await shot('sprint-card')
  await tab.goto('/office', 7000)
  rec.resume()
  await tab.caption('Everyone working shows up in the office.')
  await sleep(6000)

  rec.pause()
  log('waiting for the reviews')
  const ids = new Set(sprint.task_ids)
  const reviewed = await until(async () => {
    const all = await api('GET', `/tasks?project_id=${seed.tip}`)
    // A story is done when its subtasks are: accept those as Rae passes them (off camera).
    // A review that ended without a verdict ("failed") is accepted by hand too, as the README says.
    // So is one Rae sent back three times: it then waits for the person ("Your call"), with no verdict.
    const yours = (x) => x.status === 'review' && !x.review_waiting && !x.review_verdict && x.review_rounds >= 3
    // And one whose review chat stalled: no verdict 20 minutes after the task reached Review.
    const stalled = (x) => x.kind === 'subtask' && x.status === 'review' && !x.review_verdict && Date.now() - Date.parse(x.updated_at) > 20 * 60e3
    for (const t of all.filter((x) => (ids.has(x.parent_id) && x.status === 'review' && ['accepted', 'failed'].includes(x.review_verdict) && !x.review_waiting) || ((ids.has(x.id) || ids.has(x.parent_id)) && (yours(x) || stalled(x))))) {
      await api('POST', `/tasks/${t.id}/accept`, { merge: true }).catch(() => api('POST', `/tasks/${t.id}/accept`, { merge: false }))
    }
    const ts = all.filter((t) => ids.has(t.id) && t.kind !== 'subtask')
    return ts.length && ts.every((t) => (t.status === 'review' && t.review_verdict === 'accepted') || t.status === 'done') ? ts : null
  }, 90, 'the reviews')
  await tab.goto(`${project}?tab=board`, 3500)
  await tab.scrollTo('Import from GitHub', 'start')
  rec.resume()
  await tab.caption('Rae, the reviewer agent, checks each story before you do.')
  await sleep(1500)
  const first = reviewed.find((t) => t.status === 'review')
  if (first) {
    await tab.click('card:' + first.title)
    await sleep(2000)
    await tab.scrollTo('Done? Your review', 'start')
    await sleep(2500)
    await shot('review-verdict')
    await tab.caption('Accept the work and merge it into main.')
    await tab.click('Also merge its branch into main').catch(() => log('no merge checkbox'))
    await sleep(600)
    await tab.click('Accept')
    await sleep(3000)
    await tab.key('Escape')
  }
  rec.pause()
  for (const t of reviewed.filter((x) => x.status === 'review' && x.id !== first?.id)) {
    await api('POST', `/tasks/${t.id}/accept`, { merge: true }).catch((e) => log(`not merged: ${e.message}`))
  }
  await sleep(4000)
  await tab.goto(planning, 3500)
  await tab.scrollTo('Scrum Master', 'start')
  rec.resume()
  await tab.caption('Everything is in main. Close the sprint…')
  await sleep(2000)
  await tab.click('Close sprint')
  await sleep(1200)
  await tab.click('Close sprint')
  await sleep(2500)

  rec.pause()
  log('waiting for the retrospective')
  await until(async () => (await api('GET', `${project}/sprints`)).find((s) => s.id === sprint.id && s.retro?.status === 'done'), 20, 'the retrospective')
  await sleep(2000)
  await tab.goto(planning, 3500)
  await tab.scrollTo('Retrospective', 'start')
  rec.resume()
  await tab.caption('…and the Scrum Master runs a retrospective with the agents, then proposes the next sprint.')
  await sleep(7000)
  await tab.caption('')
  await sleep(1000)
  rec.posterAt = 14
}
