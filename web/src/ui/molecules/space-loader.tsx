import type { CSSProperties } from 'react'
import { Mark } from '@/ui/logo'

/** Each moon's path: how wide (% of the scene), how far it leans, where the moon starts and how long a round takes. */
const ORBITS = [
  { size: 52, tilt: 72, turn: -16, from: 35, seconds: 5, moon: 11, tone: 'var(--ok)' },
  { size: 76, tilt: 74, turn: 24, from: 160, seconds: 8, moon: 15, tone: 'var(--muted)' },
  { size: 100, tilt: 76, turn: -8, from: 285, seconds: 13, moon: 20, tone: 'var(--accent)' },
]

/** Faint stars: where (% of the window), how big (px) and when each one dims. */
const STARS = [
  [8, 14, 2, 0], [21, 72, 3, 1.1], [15, 41, 2, 2.3], [31, 22, 2, 0.6], [38, 86, 2, 1.8], [46, 9, 3, 2.7], [57, 79, 2, 0.3],
  [64, 17, 2, 1.5], [71, 91, 3, 2.1], [78, 34, 2, 0.9], [84, 66, 2, 2.9], [91, 12, 3, 1.3], [94, 83, 2, 0.4], [5, 90, 2, 1.9],
] as const

/**
 * The app's loading screen: the mark in the middle and three moons going round it, passing in front and behind.
 * CSS only (`.space-*` in index.css). It covers the window, appears after a moment so a fast load never flashes it,
 * and stands still for people who asked for less motion.
 */
export function SpaceLoader({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} aria-busy="true" className="fixed inset-0 z-50 overflow-hidden bg-bg">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="space-appear absolute inset-0 grid place-items-center">
        {STARS.map(([x, y, size, delay]) => (
          <i key={`${x}-${y}`} className="space-star" style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, animationDelay: `${delay}s` }} />
        ))}
        <div className="space-scene">
          <div className="space-glow" />
          <Mark size={76} />
          {ORBITS.map((o) => (
            <div
              key={o.size}
              className="space-orbit"
              style={{ '--size': `${o.size}%`, '--tilt': `${o.tilt}deg`, '--turn': `${o.turn}deg`, '--from': `${o.from}deg`, '--round': `${o.seconds}s`, '--moon': `${o.moon}px`, '--tone': o.tone } as CSSProperties}
            >
              <div className="space-arm">
                <div className="space-moon" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
