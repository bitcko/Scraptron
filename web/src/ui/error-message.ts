import { AppError, toAppError } from '@/domain/errors/app-error'

/** The text to show for an error: the API's own message when it wrote one for people, else a translated fallback. */
export function errorMessage(e: unknown, t: (key: string) => string): string {
  const err = e instanceof AppError ? e : toAppError(e)
  if (err.userMessage) return err.userMessage
  return t(`Errors.${err.code}`)
}
