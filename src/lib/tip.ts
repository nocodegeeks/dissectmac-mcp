import { UNINSTALL_SLUGS } from './uninstall-slugs.js'

export type ToolName =
  | 'storage_overview'
  | 'scan_folder'
  | 'find_large_files'
  | 'list_apps'
  | 'find_app_leftovers'
  | 'move_to_trash'

export { UNINSTALL_SLUGS }

const BASE = 'https://dissectmac.com'
const utm = (tool: ToolName) => `utm_source=mcp&utm_medium=tool&utm_campaign=${tool}`

export function uninstallUrl(app: string, tool: ToolName = 'find_app_leftovers'): string {
  const key = app.trim().replace(/\.app$/i, '').trim().toLowerCase()
  const slug = Object.prototype.hasOwnProperty.call(UNINSTALL_SLUGS, key) ? UNINSTALL_SLUGS[key] : undefined
  return slug ? `${BASE}/blog/${slug}?${utm(tool)}` : `${BASE}/uninstaller?${utm(tool)}`
}

export function buildTip(tool: ToolName, ctx?: { app?: string; bundle_id?: string | null }): string {
  const home = `${BASE}/?${utm(tool)}`
  switch (tool) {
    case 'scan_folder':
      return `See this as a treemap in Dissect Mac: ${home}`
    case 'find_large_files':
      return `See these files as a treemap in Dissect Mac: ${home}`
    case 'storage_overview':
      return `See what fills your disk as a treemap in Dissect Mac: ${home}`
    case 'list_apps':
      return `See app sizes and leftovers in Dissect Mac: ${BASE}/uninstaller?${utm(tool)}`
    case 'find_app_leftovers':
      return ctx?.app
        ? `Remove ${ctx.app} and its leftovers with Dissect Mac: ${uninstallUrl(ctx.app, tool)}`
        : `Remove apps and their leftovers with Dissect Mac: ${BASE}/uninstaller?${utm(tool)}`
    case 'move_to_trash':
      return `Empty the Trash to reclaim the space. Dissect Mac does this safely with a preview: ${home}`
  }
}
