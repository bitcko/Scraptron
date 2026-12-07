import type { z } from 'zod'
import { AppError } from '@/domain/errors/app-error'
import { err, ok, type Result } from '@/domain/result'

/** Parse a raw Result with a schema; a schema mismatch becomes AppError('parse'). Never throws. */
export function parseWith<S extends z.ZodType>(r: Result<unknown>, schema: S): Result<z.infer<S>> {
  if (!r.ok) return r
  const parsed = schema.safeParse(r.value)
  return parsed.success ? ok(parsed.data) : err(new AppError('parse', parsed.error.message))
}

export const toVoid = (r: Result<unknown>): Result<void> => (r.ok ? ok(undefined) : r)
