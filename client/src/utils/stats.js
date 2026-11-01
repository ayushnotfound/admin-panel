// Comparing one number with another.

// now vs before, as a percentage with one decimal: (120 vs 100) → 20.
//
// `null` when there is nothing to divide by — a jump from 0 isn't "+100%", it has no percentage
// at all, and pretending otherwise would be making up a figure. Every card in the app relies on
// that: StatCard shows "New", or the caller's own explanation, instead of a number nobody can
// stand behind. (The server does exactly the same in dashboardController.js.)
export function percentChange(now, before) {
  if (!before) return null
  return Math.round(((now - before) / before) * 1000) / 10
}
