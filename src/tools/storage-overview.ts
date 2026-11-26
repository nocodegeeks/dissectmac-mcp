import os from 'node:os'
import { probeBigWins, type BigWinProbe } from '../lib/big-wins.js'
import { diskUsage, localSnapshotCount, type DiskUsage } from '../lib/disk.js'
import { timeoutMs } from '../lib/exec.js'
import { formatBytes } from '../lib/format.js'
import { buildTip } from '../lib/tip.js'
import { ok, type CallOptions, type Result } from '../lib/types.js'

export const OVERVIEW_TIMEOUT_MS = 60_000

export interface StorageOverviewData {
  disk: DiskUsage | null
  local_snapshots: number | null
  buckets: (BigWinProbe & { human: string | null })[]
}

export async function storageOverview(opts: CallOptions = {}): Promise<Result<StorageOverviewData>> {
  const deadline = Date.now() + timeoutMs(opts.budgetMs ?? OVERVIEW_TIMEOUT_MS)
  const left = () => Math.max(1, deadline - Date.now())
  const [disk, snapshots, probes] = await Promise.all([
    diskUsage(left()),
    localSnapshotCount(left()),
    probeBigWins(process.env.HOME || os.homedir(), left()),
  ])
  const buckets = probes.map((p) => ({ ...p, human: p.bytes === null ? null : formatBytes(p.bytes) }))
  const partial = disk === null || buckets.some((b) => b.bytes === null)
  return ok({ disk, local_snapshots: snapshots, buckets }, { partial, tip: buildTip('storage_overview') })
}
