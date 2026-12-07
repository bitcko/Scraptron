/** Choices saved in this browser before the rename to Scraptron: kept under their new names. Call once at start. */
export function adoptOldChoices(store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  for (const name of ['theme', 'sidebar.collapsed']) {
    const old = store.getItem(`hq.${name}`)
    if (old === null) continue
    if (store.getItem(`scraptron.${name}`) === null) store.setItem(`scraptron.${name}`, old)
    store.removeItem(`hq.${name}`)
  }
}
