// Dates in words.
//
// It lives on its own because two very different parts of the app want the same sentence: the
// notification bell ("3 minutes ago") and the manager's team table ("last seen 6 days ago").
// Written twice, one of them would eventually round differently from the other.

// Intl.RelativeTimeFormat does the grammar (and the language) for us.
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

const UNITS = [
  ['minute', 60_000],
  ['hour', 3_600_000],
  ['day', 86_400_000],
]

// "3 minutes ago", "2 days ago", "just now" — for anywhere that is about RECENCY rather than
// about which day it was. `null` (somebody who has never signed in) gets "never".
export function timeAgo(date) {
  if (!date) return 'never'

  const ms = Date.now() - new Date(date).getTime()
  if (ms < 60_000) return 'just now'

  // Walk up the units and use the biggest one that still gives a number of 1 or more:
  // 90 minutes is "1 hour ago", not "90 minutes ago".
  let [unit, size] = UNITS[0]
  for (const [nextUnit, nextSize] of UNITS) {
    if (ms >= nextSize) [unit, size] = [nextUnit, nextSize]
  }
  // Negative, because "ago" is the past: format(-2, 'day') → "2 days ago"
  return relative.format(-Math.floor(ms / size), unit)
}
