import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// A SUBMITTED WEEKLY REPORT (API.md, section 17 — Phase 25).
//
// Phase 22 built the weekly report as something the server WORKS OUT: how many orders, how much
// money, which products, compared with the week before, recomputed every time it is asked for
// and stored nowhere. That part doesn't change here, and this collection deliberately does not
// copy a single one of those numbers.
//
// What it stores is the half a database cannot work out: **what the person says about the
// week**. "The card machine was down on Thursday" is not in any order, and nobody will ever
// derive "we should order more of the blue ones" from a pile of receipts.
//
// So one row here = one person's words about one week, plus their manager's reply. Read it next
// to `GET /reports/weekly?week=…&person=…` (the numbers) and you have the whole report; the two
// are joined by the same two things the page already knows, the week key and the person.
//
// WHY NOT STORE THE NUMBERS TOO? Because then a late return would make the report disagree
// with the shop's own figures for ever, and the saved copy would be the one nobody could fix.
// The same rule as `status` on a customer and `won` on a lead: never store a fact the app can
// work out, because a copy is a thing that can disagree with what it was copied from.

const personSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
  },
  { _id: false },
)

const weeklyReportSchema = new mongoose.Schema(
  {
    // '2026-W44' — ISO 8601, the same key the weekly report endpoint takes (utils/weeks.js).
    // A key rather than two dates: a week is one thing, and `2026-W44` can't be half a week.
    week: { type: String, required: true, match: /^\d{4}-W\d{2}$/ },

    // Who wrote it. A COPY of the name, like `createdBy` on an order — "Ella Employee wrote
    // this on the 2nd of November" is history, and it must still read correctly after Ella's
    // account is gone. (The reporting line it is read through is the *current* fact, and that
    // lives on the user, as `User.manager`.)
    author: { type: personSchema, required: true },

    // The three questions. All optional on purpose: a quiet week may genuinely have nothing
    // under "what got in the way", and forcing three paragraphs only teaches people to type
    // "n/a".
    highlights: { type: String, trim: true, maxlength: 2000, default: '' },
    challenges: { type: String, trim: true, maxlength: 2000, default: '' },
    nextWeek: { type: String, trim: true, maxlength: 2000, default: '' },

    // The manager's reply. ABSENT until somebody reviews it — which is also what `status`
    // below is worked out from, so there is no second field to keep in step.
    review: {
      type: new mongoose.Schema(
        {
          by: { type: personSchema, required: true },
          comment: { type: String, trim: true, maxlength: 2000, default: '' },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        const report = toJSON().transform(doc, ret)
        // `status` is WORKED OUT, never stored: a report is 'reviewed' exactly when it has a
        // review on it. Stored as well, the two could disagree — and then which one is true?
        // (The same reasoning as a customer's `status` and a lead's `won`.)
        if (report.week) report.status = report.review ? 'reviewed' : 'submitted'
        return report
      },
    },
  },
)

// ONE report per person per week. The unique index is what makes that true even when two
// browser tabs submit at the same moment — the second one gets a duplicate-key error, which
// the error handler turns into a 409 with `errors.week` (middleware/errorHandler.js).
weeklyReportSchema.index({ 'author.id': 1, week: 1 }, { unique: true })
// The list is "this week's reports, newest first", and a manager's list is their team's
weeklyReportSchema.index({ week: 1, createdAt: -1 })

const WeeklyReport = mongoose.model('WeeklyReport', weeklyReportSchema)

export default WeeklyReport
