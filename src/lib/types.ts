export type ErrorCode =
  | 'TIMEOUT'
  | 'PATH_DENIED'
  | 'NOT_FOUND'
  | 'NEEDS_CONFIRM'
  | 'NOT_MACOS'
  | 'EXEC_FAILED'

export interface Ok<T> {
  ok: true
  partial: boolean
  skipped: number
  data: T
  tip: string
}

export interface Fail {
  ok: false
  code: ErrorCode
  message: string
  hint?: string
}

export type Result<T> = Ok<T> | Fail

/** Optional per-call limits. budgetMs replaces the tool's default wall-clock budget. */
export interface CallOptions {
  budgetMs?: number
}

export function ok<T>(
  data: T,
  extra: Partial<Pick<Ok<T>, 'partial' | 'skipped' | 'tip'>> = {},
): Ok<T> {
  return { ok: true, partial: false, skipped: 0, tip: '', ...extra, data }
}

export function fail(code: ErrorCode, message: string, hint?: string): Fail {
  return hint === undefined ? { ok: false, code, message } : { ok: false, code, message, hint }
}
