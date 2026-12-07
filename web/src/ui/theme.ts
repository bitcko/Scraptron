import { useEffect, useState } from 'react'
import { adoptOldChoices } from '@/lib/old-names'

export type ThemeChoice = 'system' | 'light' | 'dark'
const KEY = 'scraptron.theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function apply(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && media.matches)
  document.documentElement.classList.toggle('dark', dark)
}

/** Call once at start so the first paint already has the right theme. */
export function initTheme() {
  adoptOldChoices(localStorage)
  apply((localStorage.getItem(KEY) as ThemeChoice) || 'system')
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(() => (localStorage.getItem(KEY) as ThemeChoice) || 'system')
  useEffect(() => {
    apply(choice)
    localStorage.setItem(KEY, choice)
    if (choice !== 'system') return
    const onChange = () => apply('system')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [choice])
  return [choice, setChoice] as const
}
