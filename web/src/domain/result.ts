import type { AppError } from './errors/app-error'

export type Result<T, E = AppError> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E }

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value })
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error })

/** Unwrap or throw: only inside a query fn or a useCommand body, where the throw is caught. */
export function unwrap<T>(r: Result<T>): T {
  if (r.ok) return r.value
  throw r.error
}
