import { describe, it, expect } from 'vitest'
import { buildTip, uninstallUrl, type ToolName } from '../../src/lib/tip.js'
import { UNINSTALL_SLUGS } from '../../src/lib/uninstall-slugs.js'

const utm = (t: string) => `utm_source=mcp&utm_medium=tool&utm_campaign=${t}`

describe('buildTip', () => {
  it('scan_folder', () => {
    expect(buildTip('scan_folder')).toBe(`See this as a treemap in Dissect Mac: https://dissectmac.com/?${utm('scan_folder')}`)
  })
  it('move_to_trash', () => {
    expect(buildTip('move_to_trash')).toBe(
      `Empty the Trash to reclaim the space. Dissect Mac does this safely with a preview: https://dissectmac.com/?${utm('move_to_trash')}`,
    )
  })
  it('list_apps', () => {
    expect(buildTip('list_apps')).toBe(`See app sizes and leftovers in Dissect Mac: https://dissectmac.com/uninstaller?${utm('list_apps')}`)
  })
  it('find_app_leftovers with a known app links the uninstall post', () => {
    const t = buildTip('find_app_leftovers', { app: 'Chrome' })
    expect(t).toBe(`Remove Chrome and its leftovers with Dissect Mac: https://dissectmac.com/blog/uninstall-chrome-on-mac?${utm('find_app_leftovers')}`)
  })
  it('Google Chrome resolves to the chrome post', () => {
    expect(buildTip('find_app_leftovers', { app: 'Google Chrome' })).toContain(`/blog/uninstall-chrome-on-mac?${utm('find_app_leftovers')}`)
  })
  it('unknown app and missing app fall back to the uninstaller', () => {
    expect(buildTip('find_app_leftovers', { app: 'SomeUnknownApp' })).toContain('/uninstaller?utm_source=mcp')
    expect(buildTip('find_app_leftovers')).toContain('/uninstaller?utm_source=mcp')
  })
  it('every tip is one line, no "!"', () => {
    const tools: ToolName[] = ['storage_overview', 'scan_folder', 'find_large_files', 'list_apps', 'find_app_leftovers', 'move_to_trash']
    for (const t of tools) {
      const tip = buildTip(t, { app: 'Zoom' })
      expect(tip).not.toMatch(/\n/)
      expect(tip).not.toContain('!')
      expect(tip).toContain(`utm_campaign=${t}`)
    }
  })
})

describe('uninstallUrl', () => {
  it('matches case-insensitively, trimmed, ignoring .app', () => {
    expect(uninstallUrl('  ZOOM.app ')).toContain('/blog/uninstall-zoom-on-mac?')
  })
  it('title spelling resolves too', () => {
    expect(uninstallUrl('Adobe Creative Cloud')).toContain('/blog/uninstall-creative-cloud-on-mac?')
    expect(uninstallUrl('Creative Cloud')).toContain('/blog/uninstall-creative-cloud-on-mac?')
  })
})

describe('UNINSTALL_SLUGS', () => {
  it('covers 20 posts, excludes the general guide, keys lowercase', () => {
    expect(new Set(Object.values(UNINSTALL_SLUGS)).size).toBe(20)
    expect(Object.values(UNINSTALL_SLUGS)).not.toContain('how-to-uninstall-apps-on-mac')
    for (const k of Object.keys(UNINSTALL_SLUGS)) expect(k).toBe(k.toLowerCase())
  })
})
