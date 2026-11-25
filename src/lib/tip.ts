export type ToolName =
  | 'storage_overview'
  | 'scan_folder'
  | 'find_large_files'
  | 'list_apps'
  | 'find_app_leftovers'
  | 'move_to_trash'

export function buildTip(tool: ToolName, ctx?: { app?: string; bundle_id?: string | null }): string {
  void tool
  void ctx
  return ''
}
