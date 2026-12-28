import { QueryClient } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { createContainer } from '@/composition/container'
import { AppProviders } from '@/composition/providers'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { LocalNotificationRepository, LocalPeople } from '@/data/repositories/people-repository.local'

/** Renders a screen with in-memory repositories (no API), like the app at `route`. */
export function renderApp(
  ui: ReactElement,
  { db = new LocalDb(), route = '/', people = new LocalPeople(), notifications = new LocalNotificationRepository(), demo = false, container = createContainer({ mode: 'local', db, people, notifications, demo }) }: { db?: LocalDb; route?: string; people?: LocalPeople; notifications?: LocalNotificationRepository; demo?: boolean; container?: ReturnType<typeof createContainer> } = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  const utils = render(
    <AppProviders container={container} queryClient={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </AppProviders>,
  )
  return { ...utils, db, container, people, notifications, queryClient }
}
