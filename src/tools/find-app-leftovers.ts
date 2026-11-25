import { findAppLeftovers as find, type LeftoversData } from '../lib/leftovers.js'
import type { Result } from '../lib/types.js'

export function findAppLeftovers(input: { app: string }): Promise<Result<LeftoversData>> {
  return find(input)
}
