import { z } from 'zod'
import { AccountPromptSchema, ProjectAccountsSchema, WorkerAccountSchema, type Provider } from '@/domain/models'
import type { AccountRepository } from '@/domain/repositories'
import type { AccountRemoteService } from '@/data/services/remote/accounts-remote-service'
import { parseWith, toVoid } from './parse'

export class AccountRepositoryImpl implements AccountRepository {
  private readonly s: AccountRemoteService
  constructor(s: AccountRemoteService) {
    this.s = s
  }
  list = async (worker: string) => parseWith(await this.s.list(worker), z.array(WorkerAccountSchema))
  mine = async () => parseWith(await this.s.mine(), z.array(WorkerAccountSchema))
  add = async (worker: string, i: { tool: Provider; label: string; apiKey?: string }) =>
    parseWith(await this.s.add(worker, { tool: i.tool, label: i.label, ...(i.apiKey ? { api_key: i.apiKey } : {}) }), WorkerAccountSchema)
  signIn = async (id: string, apiKey?: string) => parseWith(await this.s.signIn(id, apiKey), WorkerAccountSchema)
  sendCode = async (id: string, code: string) => toVoid(await this.s.sendCode(id, code))
  prompt = async (id: string) => parseWith(await this.s.prompt(id), AccountPromptSchema)
  signOut = async (id: string) => toVoid(await this.s.signOut(id))
  remove = async (id: string) => toVoid(await this.s.remove(id))
  project = async (projectId: string) => parseWith(await this.s.project(projectId), ProjectAccountsSchema)
  setProject = async (projectId: string, tool: Provider, accountId: string | null) => parseWith(await this.s.setProject(projectId, tool, accountId), ProjectAccountsSchema)
}
