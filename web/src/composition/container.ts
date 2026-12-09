// Composition root: the only place data implementations are constructed.
import { EventSourceLiveEvents, LocalLiveEvents } from '@/data/http/event-stream'
import { FetchHttpClient } from '@/data/http/http-client'
import { AuthRepositoryImpl, NotificationRepositoryImpl, PeopleRepositoryImpl } from '@/data/repositories/people-repository.impl'
import { LocalAuthRepository, LocalNotificationRepository, LocalPeople, LocalPeopleRepository } from '@/data/repositories/people-repository.local'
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
import { AccountRepositoryImpl } from '@/data/repositories/accounts-repository.impl'
import { LocalAccountRepository } from '@/data/repositories/accounts-repository.local'
import { AccountRemoteService } from '@/data/services/remote/accounts-remote-service'
import { DemoUsageRepository, LocalUsageRepository, seedDemo } from '@/data/repositories/local-demo'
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

export function createContainer(opts: { mode: 'remote' | 'local'; db?: LocalDb; people?: LocalPeople; notifications?: LocalNotificationRepository; demo?: boolean }): Container {
  if (opts.mode === 'local') {
    const db = opts.db ?? new LocalDb()
    const people = opts.people ?? new LocalPeople()
    const sessions = new LocalSessionRepository(db)
    const workers = new LocalWorkerRepository()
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
