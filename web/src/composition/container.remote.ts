// The server's repositories, wired for the browser. Apart from the in-memory ones (`container.ts`), so a normal
// build doesn't carry those: they are for tests and the demo build (`VITE_DATA_MODE=local`).
import { EventSourceLiveEvents } from '@/data/http/event-stream'
import { FetchHttpClient } from '@/data/http/http-client'
import { AuthRepositoryImpl, NotificationRepositoryImpl, PeopleRepositoryImpl } from '@/data/repositories/people-repository.impl'
import { AuthRemoteService, NotificationRemoteService, PeopleRemoteService } from '@/data/services/remote/people-remote-service'
import {
  AgentRepositoryImpl,
  DashboardRepositoryImpl,
  ProjectRepositoryImpl,
  SessionRepositoryImpl,
  TaskRepositoryImpl,
  TeamRepositoryImpl,
  WorkerRepositoryImpl,
  ManagerRepositoryImpl,
  MemoryRepositoryImpl,
  UsageRepositoryImpl,
} from '@/data/repositories/scraptron-repositories.impl'
import { AccountRepositoryImpl } from '@/data/repositories/accounts-repository.impl'
import { AccountRemoteService } from '@/data/services/remote/accounts-remote-service'
import {
  AgentRemoteService,
  DashboardRemoteService,
  ProjectRemoteService,
  SessionRemoteService,
  WorkerRemoteService,
  ManagerRemoteService,
  MemoryRemoteService,
  TaskRemoteService,
  TeamRemoteService,
  UsageRemoteService,
} from '@/data/services/remote/scraptron-remote-services'
import type { AccountRepository, AuthRepository, NotificationRepository, PeopleRepository, AgentRepository, DashboardRepository, LiveEvents, ProjectRepository, SessionRepository, TaskRepository, TeamRepository, WorkerRepository, ManagerRepository, MemoryRepository, UsageRepository } from '@/domain/repositories'

export interface Container {
  projects: ProjectRepository
  teams: TeamRepository
  agents: AgentRepository
  tasks: TaskRepository
  dashboard: DashboardRepository
  sessions: SessionRepository
  workers: WorkerRepository
  /** More tool accounts on your workers, and the one each project uses. */
  accounts: AccountRepository
  live: LiveEvents
  manager: ManagerRepository
  memory: MemoryRepository
  auth: AuthRepository
  people: PeopleRepository
  notifications: NotificationRepository
  /** What agents used (made-up numbers in the demo build). */
  usage: UsageRepository
}

export function createRemoteContainer(): Container {
  // Browsers sign in with a cookie (the page carries no token).
  const http = new FetchHttpClient()
  const sessions = new SessionRemoteService(http)
  return {
    projects: new ProjectRepositoryImpl(new ProjectRemoteService(http)),
    teams: new TeamRepositoryImpl(new TeamRemoteService(http)),
    agents: new AgentRepositoryImpl(new AgentRemoteService(http)),
    tasks: new TaskRepositoryImpl(new TaskRemoteService(http)),
    dashboard: new DashboardRepositoryImpl(new DashboardRemoteService(http)),
    sessions: new SessionRepositoryImpl(sessions),
    workers: new WorkerRepositoryImpl(new WorkerRemoteService(http)),
    accounts: new AccountRepositoryImpl(new AccountRemoteService(http)),
    live: new EventSourceLiveEvents(),
    manager: new ManagerRepositoryImpl(new ManagerRemoteService(http)),
    memory: new MemoryRepositoryImpl(new MemoryRemoteService(http)),
    auth: new AuthRepositoryImpl(new AuthRemoteService(http)),
    people: new PeopleRepositoryImpl(new PeopleRemoteService(http)),
    notifications: new NotificationRepositoryImpl(new NotificationRemoteService(http)),
    usage: new UsageRepositoryImpl(new UsageRemoteService(http)),
  }
}
