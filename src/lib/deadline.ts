const CUT = Symbol('cut')

/**
 * Runs `fn` over `items` with at most `concurrency` in flight, all sharing one wall-clock
 * `deadline` (ms since epoch). Each call gets the time left and is raced against it. An item
 * that starts after the deadline, is still running at the deadline, or throws gets
 * `onCut(item)` instead, and `partial` is true. Results keep the input order.
 */
export async function mapWithDeadline<T, R>(
  items: T[],
  deadline: number,
  concurrency: number,
  fn: (item: T, remainingMs: number) => Promise<R>,
  onCut: (item: T) => R,
): Promise<{ results: R[]; partial: boolean }> {
  const results: R[] = new Array(items.length)
  let partial = false
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      const item = items[i] as T
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        results[i] = onCut(item)
        partial = true
        continue
      }
      let timer: NodeJS.Timeout | undefined
      const cutoff = new Promise<typeof CUT>((r) => {
        timer = setTimeout(() => r(CUT), remaining)
      })
      try {
        const v = await Promise.race([fn(item, remaining), cutoff])
        if (v === CUT) {
          results[i] = onCut(item)
          partial = true
        } else {
          results[i] = v
        }
      } catch {
        results[i] = onCut(item)
        partial = true
      } finally {
        clearTimeout(timer)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(0, Math.min(concurrency, items.length)) }, worker))
  return { results, partial }
}
