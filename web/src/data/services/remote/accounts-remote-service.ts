import type { HttpClient } from '@/data/http/http-client'
import type { Provider } from '@/domain/models'

/** The account routes (`src/routes/accounts.rs`). */
export class AccountRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = (worker: string) => this.http.request('GET', `/workers/${encodeURIComponent(worker)}/accounts`)
  mine = () => this.http.request('GET', '/accounts')
  add = (worker: string, b: { tool: Provider; label: string; api_key?: string }) => this.http.request('POST', `/workers/${encodeURIComponent(worker)}/accounts`, b)
  signIn = (id: string, apiKey?: string) => this.http.request('POST', `/accounts/${encodeURIComponent(id)}/sign-in`, apiKey ? { api_key: apiKey } : {})
  sendCode = (id: string, code: string) => this.http.request('POST', `/accounts/${encodeURIComponent(id)}/code`, { code })
  prompt = (id: string) => this.http.request('GET', `/accounts/${encodeURIComponent(id)}/prompt`)
  signOut = (id: string) => this.http.request('POST', `/accounts/${encodeURIComponent(id)}/sign-out`, {})
  remove = (id: string) => this.http.request('DELETE', `/accounts/${encodeURIComponent(id)}`)
  project = (projectId: string) => this.http.request('GET', `/projects/${encodeURIComponent(projectId)}/accounts`)
  setProject = (projectId: string, tool: Provider, accountId: string | null) => this.http.request('PUT', `/projects/${encodeURIComponent(projectId)}/accounts`, { tool, account_id: accountId })
}
