import { createContext, useContext } from 'react'
import type { Container } from './container'

// Kept apart from providers.tsx so features can read the container without an import cycle.
export const ContainerCtx = createContext<Container | null>(null)

export function useRepositories(): Container {
  const c = useContext(ContainerCtx)
  if (!c) throw new Error('useRepositories outside <AppProviders>')
  return c
}
