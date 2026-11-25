const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  let i = 0
  let v = n
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024
    i++
  }
  return i === 0 ? `${Math.round(v)} B` : `${v.toFixed(1)} ${UNITS[i]}`
}

export function expandHome(p: string): string {
  const home = process.env.HOME
  if (!home) return p
  if (p === '~') return home
  if (p.startsWith('~/')) return home + p.slice(1)
  return p
}
