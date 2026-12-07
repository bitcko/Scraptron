/** What a robot does in a lounge place: plays ping pong (standing, two by two) or has a coffee (seated). */
export type LoungeKind = 'pong' | 'coffee'

/**
 * Who rests where in the lounge. Agents already there keep their place, so nobody jumps around when someone
 * else comes or goes. Newcomers first join a ping pong player who has no partner, then take a free table
 * two at a time, then the coffee places in order. Agents not in the result stay at their desks (the lounge
 * is full). `idle`: the agents not at work, in a stable order; `places`: the lounge's places, ping pong
 * places in pairs one after the other.
 */
export function seatLounge(prev: ReadonlyMap<string, number>, idle: readonly string[], places: readonly LoungeKind[]): Map<string, number> {
  const next = new Map<string, number>()
  const taken = new Set<number>()
  for (const id of idle) {
    const at = prev.get(id)
    if (at !== undefined && at < places.length && !taken.has(at)) {
      next.set(id, at)
      taken.add(at)
    }
  }
  const newcomers = idle.filter((id) => !next.has(id))
  const take = (at: number) => {
    next.set(newcomers.shift()!, at)
    taken.add(at)
  }
  const pairs: [number, number][] = []
  for (let i = 0; i + 1 < places.length; i++) {
    if (places[i] === 'pong' && places[i + 1] === 'pong') {
      pairs.push([i, i + 1])
      i++
    }
  }
  for (const [a, b] of pairs) {
    if (!newcomers.length) break
    if (taken.has(a) !== taken.has(b)) take(taken.has(a) ? b : a)
  }
  for (const [a, b] of pairs) {
    if (newcomers.length < 2) break
    if (!taken.has(a) && !taken.has(b)) {
      take(a)
      take(b)
    }
  }
  places.forEach((kind, at) => {
    if (kind === 'coffee' && newcomers.length && !taken.has(at)) take(at)
  })
  return next
}
