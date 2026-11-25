import os from 'node:os'
import { APPS_TIMEOUT_MS, listInstalledApps, type InstalledApp } from '../lib/apps.js'
import { timeoutMs } from '../lib/exec.js'
import { buildTip } from '../lib/tip.js'
import { ok, type Result } from '../lib/types.js'

export async function listApps(): Promise<Result<{ apps: InstalledApp[] }>> {
  const { apps, partial } = await listInstalledApps(process.env.HOME || os.homedir(), timeoutMs(APPS_TIMEOUT_MS))
  return ok({ apps }, { partial, tip: buildTip('list_apps') })
}
