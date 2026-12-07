import { AppError, type AppErrorCode } from '@/domain/errors/app-error'
import { err, ok, type Result } from '@/domain/result'

export interface HttpClient {
  request(method: string, path: string, body?: unknown): Promise<Result<unknown>>
}

const CODES: Record<number, AppErrorCode> = { 400: 'validation', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 429: 'too_many' }

/** Same-origin fetch to the API (the sign-in cookie goes along). Never throws: failures become AppError. */
export class FetchHttpClient implements HttpClient {
  private readonly base: string

  constructor(base = '/api') {
    this.base = base
  }

  async request(method: string, path: string, body?: unknown): Promise<Result<unknown>> {
    let res: Response
    try {
      // A file (a recording, an attachment) goes as it is, with its own type; anything else as JSON.
      const file = typeof Blob !== 'undefined' && body instanceof Blob
      res = await fetch(this.base + path, {
        method,
        headers: file ? { 'Content-Type': body.type || 'application/octet-stream' } : body !== undefined ? { 'Content-Type': 'application/json' } : {},
        credentials: 'same-origin',
        body: file ? body : body !== undefined ? JSON.stringify(body) : undefined,
      })
    } catch (e) {
      return err(new AppError('network', String(e)))
    }
    if (res.status === 204) return ok(undefined)
    let data: unknown = null
    try {
      data = await res.json()
    } catch {
      // empty or non-JSON body
    }
    if (res.ok) return ok(data)
    const apiMessage = (data as { error?: unknown } | null)?.error
    const code = CODES[res.status] ?? 'server'
    // Scraptron's own messages are written for people; others (and 5xx) get a translated fallback.
    const userMessage = ['validation', 'not_found', 'conflict', 'forbidden', 'unauthorized', 'too_many'].includes(code) && typeof apiMessage === 'string' ? apiMessage : undefined
    return err(new AppError(code, `${method} ${path} → ${res.status}`, userMessage, res.status))
  }
}


