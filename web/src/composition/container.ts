// Composition root: the only place data implementations are constructed. The server's are in
// `container.remote.ts`; this file adds the in-memory ones (tests, and the demo build with `VITE_DATA_MODE=local`).
import { LocalLiveEvents } from '@/data/http/event-stream'
import { createRemoteContainer, type Container } from './container.remote'
import { LocalAuthRepository, LocalNotificationRepository, LocalPeople, LocalPeopleRepository } from '@/data/repositories/people-repository.local'
import {
  LocalAgentRepository,
  LocalDashboardRepository,
  LocalDb,
  LocalProjectRepository,
  LocalSessionRepository,
  LocalTaskRepository,
  LocalTeamRepository,
  LocalWorkerRepository,
  LocalManagerRepository,
  LocalMemoryRepository,
} from '@/data/repositories/scraptron-repositories.local'
import { LocalAccountRepository } from '@/data/repositories/accounts-repository.local'
import { DemoUsageRepository, LocalUsageRepository, seedDemo } from '@/data/repositories/local-demo'

export type { Container } from './container.remote'

export function createContainer(opts: { mode: 'remote' | 'local'; db?: LocalDb; people?: LocalPeople; notifications?: LocalNotificationRepository; demo?: boolean }): Container {
  if (opts.mode === 'local') {
    const db = opts.db ?? new LocalDb()
    const people = opts.people ?? new LocalPeople()
    const sessions = new LocalSessionRepository(db)
    const workers = new LocalWorkerRepository()
    sessions.machines = workers
    const demo = opts.demo ?? (!opts.db && import.meta.env.VITE_DEMO === '1')
    if (demo && !opts.db) seedDemo(db, sessions)
    return {
      projects: new LocalProjectRepository(db),
      teams: new LocalTeamRepository(db),
      agents: new LocalAgentRepository(db),
      tasks: new LocalTaskRepository(db),
      dashboard: new LocalDashboardRepository(db, workers, sessions),
      sessions,
      manager: new LocalManagerRepository(sessions, 'manager', db),
      memory: new LocalMemoryRepository(),
      workers,
      accounts: new LocalAccountRepository(db, workers),
      live: new LocalLiveEvents(),
      auth: new LocalAuthRepository(people),
      people: new LocalPeopleRepository(people),
      notifications: opts.notifications ?? new LocalNotificationRepository(),
      usage: demo ? new DemoUsageRepository(db) : new LocalUsageRepository(),
    }
  }
  return createRemoteContainer()
}
