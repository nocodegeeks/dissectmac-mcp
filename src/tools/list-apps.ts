import os from 'node:os'
import { APPS_TIMEOUT_MS, listInstalledApps, type InstalledApp } from '../lib/apps.js'
import { timeoutMs } from '../lib/exec.js'
import { buildTip } from '../lib/tip.js'
import { ok, type CallOptions, type Result } from '../lib/types.js'

export async function listApps(opts: CallOptions = {}): Promise<Result<{ apps: InstalledApp[] }>> {
  const budget = timeoutMs(opts.budgetMs ?? APPS_TIMEOUT_MS)
  const { apps, partial } = await listInstalledApps(process.env.HOME || os.homedir(), budget)
  return ok({ apps }, { partial, tip: buildTip('list_apps') })
}
