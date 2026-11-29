// The server's clock is UTC (container default) but "today" for this household is the
// Korean calendar day. Anything on the server that asks "what day is it" goes through here.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 'YYYY-MM-DD' in Korea at the given instant.
export function kstDateKey(now: Date = new Date()): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}
