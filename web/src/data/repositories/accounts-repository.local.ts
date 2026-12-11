import { AppError } from '@/domain/errors/app-error'
import { PROVIDERS, TOOL_INFO, type AccountPrompt, type ProjectAccounts, type Provider, type WorkerAccount } from '@/domain/models'
import type { AccountRepository } from '@/domain/repositories'
import { err, ok, type Result } from '@/domain/result'
import type { LocalDb, LocalWorkerRepository } from './scraptron-repositories.local'

const NAMES: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity CLI' }
const invalid = (msg: string) => err(new AppError('validation', msg, msg, 400))
const conflict = (msg: string) => err(new AppError('conflict', msg, msg, 409))
const notFound = () => err(new AppError('not_found', 'Account', 'Account not found.', 404))

/** Accounts in memory, with the server's rules: names, one Gemini key, nothing removed while a project uses it.
 *  A Claude Code or Antigravity CLI sign-in finishes when a code is sent; a Codex one when a test calls `finish`. */
export class LocalAccountRepository implements AccountRepository {
  accounts: WorkerAccount[] = []
  prompts = new Map<string, AccountPrompt>()
  /** Project id → tool → account id. */
  projects = new Map<string, Partial<Record<Provider, string>>>()
  private n = 0
  private readonly db: LocalDb
  private readonly workers: LocalWorkerRepository
  constructor(db: LocalDb, workers: LocalWorkerRepository) {
    this.db = db
    this.workers = workers
  }

  /** Puts an account straight in (tests). */
  seed(a: Omit<WorkerAccount, 'id' | 'worker_name'>): WorkerAccount {
    const w = this.workers.workers.find((x) => x.id === a.worker_id)
    const acc: WorkerAccount = { ...a, id: `acc${++this.n}`, worker_name: w?.name ?? '' }
    this.accounts.push(acc)
    return acc
  }
  /** The tool's sign-in ended well, as the worker would report. */
  finish(id: string, email: string) {
    const a = this.accounts.find((x) => x.id === id)
    if (a) Object.assign(a, { status: 'ready', email })
    this.prompts.delete(id)
  }
  /** The tool's sign-in ended badly, with the worker's reason. */
  fail(id: string, error: string) {
    const a = this.accounts.find((x) => x.id === id)
    if (a) a.status = 'signed_out'
    this.prompts.set(id, { url: '', code: '', error })
  }

  list = async (worker: string): Promise<Result<WorkerAccount[]>> => ok(this.accounts.filter((a) => a.worker_id === worker).map((a) => ({ ...a })))
  mine = async (): Promise<Result<WorkerAccount[]>> => ok(this.accounts.map((a) => ({ ...a })))
  add = async (worker: string, i: { tool: Provider; label: string; apiKey?: string }): Promise<Result<WorkerAccount>> => {
    const w = this.workers.workers.find((x) => x.id === worker)
    if (!w) return notFound()
    const label = i.label.trim()
    if (!label) return invalid('Name the account, for example Work.')
    if (label.length > 40) return invalid("The account's name is too long (40 characters at most).")
    if (!TOOL_INFO[i.tool].extraAccounts) return invalid(`${NAMES[i.tool]} keeps one login per machine (in the system's keychain), so it can't have more accounts. Its chats use the machine's own sign-in.`)
    if (i.tool === 'gemini' && !i.apiKey?.trim()) return invalid('Give the Gemini API key for this account (from Google AI Studio).')
    if (!w.online) return conflict(`${w.name} is offline. Start its worker, then sign in.`)
    if (this.accounts.some((a) => a.worker_id === worker && a.tool === i.tool && a.label === label))
      return conflict(`There is already a ${NAMES[i.tool]} account named ${label} on this machine.`)
    const a = this.seed({ worker_id: worker, tool: i.tool, label, email: '', status: 'signing_in' })
    this.start(a)
    return ok({ ...a })
  }
  private start(a: WorkerAccount) {
    a.status = 'signing_in'
    if (a.tool === 'gemini') return this.finish(a.id, '')
    const pages: Partial<Record<Provider, AccountPrompt>> = {
      codex: { url: 'https://auth.openai.com/codex/device', code: 'ABCD-1234', error: '' },
      antigravity: { url: 'https://accounts.google.com/o/oauth2/auth?x=1', code: '', error: '' },
    }
    this.prompts.set(a.id, pages[a.tool] ?? { url: 'https://claude.ai/oauth/authorize?x=1', code: '', error: '' })
  }
  signIn = async (id: string): Promise<Result<WorkerAccount>> => {
    const a = this.accounts.find((x) => x.id === id)
    if (!a) return notFound()
    this.start(a)
    return ok({ ...a })
  }
  sendCode = async (id: string, code: string): Promise<Result<void>> => {
    const a = this.accounts.find((x) => x.id === id)
    if (!a) return notFound()
    if (!code.trim()) return invalid('Paste the code from the sign-in page.')
    if (a.status !== 'signing_in' || !this.prompts.get(id)?.url) return conflict(`No sign-in is waiting for ${a.label}. Press Sign in again.`)
    this.finish(id, 'work@example.com')
    return ok(undefined)
  }
  prompt = async (id: string): Promise<Result<AccountPrompt>> => ok(this.prompts.get(id) ?? { url: '', code: '', error: '' })
  signOut = async (id: string): Promise<Result<void>> => {
    const a = this.accounts.find((x) => x.id === id)
    if (!a) return notFound()
    Object.assign(a, { status: 'signed_out', email: '' })
    return ok(undefined)
  }
  remove = async (id: string): Promise<Result<void>> => {
    const a = this.accounts.find((x) => x.id === id)
    if (!a) return notFound()
    const users = [...this.projects].filter(([, m]) => Object.values(m).includes(id)).map(([p]) => this.db.projects.find((x) => x.id === p)?.name ?? p)
    if (users.length) return conflict(`${a.label} is used by ${users.join(', ')}. Pick another account there first.`)
    this.accounts = this.accounts.filter((x) => x.id !== id)
    return ok(undefined)
  }
  project = async (projectId: string): Promise<Result<ProjectAccounts>> => {
    const m = this.projects.get(projectId) ?? {}
    const of = (t: Provider) => { const a = this.accounts.find((x) => x.id === m[t]); return a ? { ...a } : null }
    return ok(Object.fromEntries(PROVIDERS.map((t) => [t, of(t)])) as ProjectAccounts)
  }
  setProject = async (projectId: string, tool: Provider, accountId: string | null): Promise<Result<ProjectAccounts>> => {
    const m = this.projects.get(projectId) ?? {}
    if (accountId) {
      const a = this.accounts.find((x) => x.id === accountId)
      if (!a) return notFound()
      if (a.tool !== tool) return invalid(`${a.label} is a ${NAMES[a.tool]} account. Pick a ${NAMES[tool]} one.`)
      if (a.status !== 'ready') return invalid(`${a.label} is signed out. Sign in again on the Workers page.`)
      m[tool] = accountId
    } else delete m[tool]
    this.projects.set(projectId, m)
    return this.project(projectId)
  }
}
