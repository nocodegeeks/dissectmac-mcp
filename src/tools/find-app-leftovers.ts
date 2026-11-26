import { findAppLeftovers as find, type LeftoversData } from '../lib/leftovers.js'
import type { Result } from '../lib/types.js'

export function findAppLeftovers(input: { app: string }, opts: { budgetMs?: number } = {}): Promise<Result<LeftoversData>> {
  return find(input, {}, opts)
}
