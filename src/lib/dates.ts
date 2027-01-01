export const dayKey = (d: Date | string) => {
  const x = typeof d === 'string' ? new Date(d) : d
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

export const fromKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

export function dayTitle(key: string, now = new Date()): string {
  if (key === dayKey(now)) return 'Today'
  if (key === dayKey(addDays(now, -1))) return 'Yesterday'
  const d = fromKey(key)
  const near = now.getTime() - d.getTime() < 6.5 * 864e5 && d < now
  if (near) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  })
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

export const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

export function groupByDay<T extends { taken_at: string }>(rows: T[]): { key: string; rows: T[] }[] {
  const out: { key: string; rows: T[] }[] = []
  for (const r of rows) {
    const key = dayKey(r.taken_at)
    if (out.at(-1)?.key === key) out.at(-1)!.rows.push(r)
    else out.push({ key, rows: [r] })
  }
  return out
}
