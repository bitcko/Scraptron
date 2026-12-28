// The board flow: moving cards, the Running limit, and sending work back from Review with a note.
// First one small real task runs to Review so it has a chat to go back to. Takes the `board` and
// `overview-board` screenshots. Run it wide:
//   node scripts/docs-media/flows.mjs docs 4797 board --width 1680 --height 946
export default async ({ tab, rec, api, until, seed, shot, log, sleep }) => {
  const project = `/projects/${seed.tip}`
  const TITLE = 'Add a footer with the current year'
  let task = (await api('GET', `/tasks?project_id=${seed.tip}`)).find((t) => t.title === TITLE)
  if (!task) {
    task = await api('POST', '/tasks', { project_id: seed.tip, title: TITLE, status: 'approved', priority: 'low', assignee_id: seed.bo,
      description: 'A small footer under the calculator: "© <year> Tip calculator", with the year from the browser\'s clock.' })
  }
  if (task.status === 'approved') await api('POST', `/tasks/${task.id}/start`, {})
  log('waiting for the footer task to reach review')
  await until(async () => {
    const t = (await api('GET', `/tasks?project_id=${seed.tip}`)).find((x) => x.id === task.id)
    return t.status === 'review' && t.review_verdict && !t.review_waiting ? t : null
  }, 20, 'the footer task in review')
  const backlog = (await api('GET', `/tasks?project_id=${seed.tip}`)).find((t) => t.status === 'backlog' && t.kind !== 'subtask')

  await tab.goto(`${project}?tab=board`, 3500)
  await tab.scrollTo('Import from GitHub', 'start')
  await tab.eval('scrollBy(0, -90)')
  await sleep(800)
  await rec.start()
  await tab.caption('Every task of a project is a card on its board, one column per step.')
  await sleep(3000)
  if (backlog) {
    await tab.caption('Drag a card to move it, for example from the backlog to To do.')
    await tab.drag('card:' + backlog.title, 'css:section[aria-label="To do"]')
    await sleep(1500)
  }
  await tab.caption('Running takes three at a time; the rest wait in Queued until there is room.')
  await tab.moveTo(await tab.point('css:section[aria-label="Running"]'))
  await sleep(3000)
  await tab.caption('Not right yet? Drag it from Review back to Running and say what to change.')
  await tab.drag('card:' + TITLE, 'css:section[aria-label="Running"]')
  await sleep(1200)
  await tab.click('css:[role=dialog] [contenteditable=true]')
  await tab.type('Make the footer text smaller and grey.', { perKey: 30 })
  await sleep(500)
  await tab.click('Send back')
  await sleep(2000)
  await tab.caption('It goes back to the agent\'s chat with your note, and returns to Review when it is done.')
  await sleep(4500)
  rec.pause()
  // The shots come last, when cards sit in Backlog, To do, Running and Review.
  await tab.caption('')
  await tab.goto(`${project}?tab=board`, 3500)
  await tab.scrollTo('Import from GitHub', 'start')
  await tab.eval('scrollBy(0, -90)')
  await sleep(1500)
  await shot('board')
  await shot('overview-board')
  rec.posterAt = 2
}
