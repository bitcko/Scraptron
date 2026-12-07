export type AppErrorCode =
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation'
  | 'conflict'
  | 'too_many'
  | 'server'
  | 'parse'
  | 'unknown'

/**
 * Domain error. `message` is the code, never shown.
 * `userMessage` is set only when Scraptron's own API returned a message written for people (400/404/409);
 * it is safe to show as is. `technicalDetails` is never rendered.
 */
export class AppError extends Error {
  readonly code: AppErrorCode
  readonly technicalDetails?: string
  readonly userMessage?: string
  readonly status?: number

  constructor(code: AppErrorCode, technicalDetails?: string, userMessage?: string, status?: number) {
    super(code)
    this.name = 'AppError'
    this.code = code
    this.technicalDetails = technicalDetails
    this.userMessage = userMessage
    this.status = status
  }
}

export const toAppError = (e: unknown): AppError => (e instanceof AppError ? e : new AppError('unknown', String(e)))

/** Field-level validation failure raised by a view-model before any request (shown under the fields). */
export class FormValidationError extends AppError {
  readonly fields: Readonly<Record<string, string>>
  constructor(fields: Readonly<Record<string, string>>) {
    super('validation', 'form')
    this.fields = fields
  }
}
