import { HttpError } from './HttpError.js'

// CALENDAR WEEKS (Phase 22), the ISO 8601 kind: Monday to Sunday, written "2026-W44".
//
// Why not just "the last 7 days", which the Reports page already offers? Because a shop closes
// its week on Sunday. "The last 7 days" on a Wednesday is half of one week and half of another,
// which is fine for a trend and useless for "how did last week go?" — the two halves can't be
// compared with anything, and the same Saturday is counted in seven different answers.
//
// ISO 8601 has two rules worth knowing, and they are the reason this is a file rather than a
// line of arithmetic:
//   1. A week starts on MONDAY (not Sunday, as a US calendar draws it).
//   2. A week belongs to the year of its THURSDAY. So 1 January 2027 is a Friday, and it lives
//      in week 53 of 2026 — "2026-W53" — along with the Monday before it. Week 1 of a year is
//      always the week containing 4 January, for the same reason.
// Everything here is in UTC, like every other date in this app (`dateRangeFilter`, the
// dashboard's months), so a week is the same week for everybody looking at it.

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS

// A date → the Monday 00:00 UTC of its week.
// getUTCDay() counts Sunday as 0, so Sunday is turned into 7 first ("the 7th day"), and then
// going back (isoDay − 1) days always lands on the Monday.
export function weekStart(date) {
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  const isoDay = date.getUTCDay() === 0 ? 7 : date.getUTCDay()
  return new Date(midnight - (isoDay - 1) * DAY_MS)
}

// The Monday that starts week 1 of a year = the Monday of the week containing 4 January (rule 2)
const firstMondayOf = (year) => weekStart(new Date(Date.UTC(year, 0, 4)))

// A date → the key of the week it falls in: "2026-W44"
export function weekKey(date) {
  const monday = weekStart(date)
  // The week's year is its Thursday's year — Monday + 3 days
  const year = new Date(monday.getTime() + 3 * DAY_MS).getUTCFullYear()
  // Both are Mondays, so the difference is a whole number of weeks and the division is exact
  const number = Math.round((monday - firstMondayOf(year)) / WEEK_MS) + 1
  return `${year}-W${String(number).padStart(2, '0')}`
}

// "2026-W44" → the Monday that starts it. Throws a 400 for a week that doesn't exist:
// most years have 52 weeks, some have 53, and "2026-W53" either is a real week or isn't.
// The check is simply "does this Monday belong to the week you asked for?" — ask for week 53
// of a 52-week year and the arithmetic lands in week 1 of the next one, which gives it away.
export function weekFromKey(key) {
  const [year, number] = key.split('-W').map(Number)
  const monday = new Date(firstMondayOf(year).getTime() + (number - 1) * WEEK_MS)
  if (weekKey(monday) !== key) {
    throw new HttpError(400, `${key} is not a real week`, { errors: { week: `${key} is not a real week` } })
  }
  return monday
}

// Everything a report needs to know about one week, and what to call the ones either side.
//   start / end — the Monday 00:00 and the NEXT Monday 00:00, so `end` is exclusive: that is
//                 what a `$gte` / `$lt` filter wants, and it needs no "last millisecond" fudge.
//   from / to   — the Monday and the Sunday as "YYYY-MM-DD", for showing and for the CSV.
//   hasNext     — false while this is the current week: there is nothing after today to look at.
export function weekInfo(key) {
  const start = weekFromKey(key)
  const end = new Date(start.getTime() + WEEK_MS)
  const currentKey = weekKey(new Date())

  return {
    key,
    year: Number(key.slice(0, 4)),
    number: Number(key.slice(6)),
    from: start.toISOString().slice(0, 10),
    to: new Date(end.getTime() - DAY_MS).toISOString().slice(0, 10), // the Sunday
    start,
    end,
    isCurrent: key === currentKey,
    previous: weekKey(new Date(start.getTime() - WEEK_MS)),
    next: weekKey(end),
    hasNext: start.getTime() + WEEK_MS <= weekStart(new Date()).getTime(),
  }
}

// The week we are in right now, as a key — the default when nobody asks for one in particular
export const currentWeekKey = () => weekKey(new Date())
