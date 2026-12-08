import { useEffect, useState } from 'react'
import FormField from './FormField'
import { getMyWeeklyReport, submitWeeklyReport, updateWeeklyReport } from '../api/weeklyReports'
import { timeAgo } from '../utils/dates'
import './MyWeeklyReport.css'

// "YOUR WEEK IN WORDS" — the half of a weekly report that no database can work out (Phase 25).
//
// The numbers above it on the page come from the orders and are recomputed every time. This
// panel is what the person says about them: what went well, what got in the way, what is next.
// One report per person per week, so this is either a form or what was submitted.
//
// Three states, and they are all the same two fields underneath:
//   nothing yet          → the form, with Submit
//   submitted            → the words, with Edit (nobody has replied yet)
//   reviewed             → the words, locked, with the manager's reply underneath
//
// Props: week — the week key on screen ('2026-W44'), and `hasStarted`: a week that hasn't
// begun can't be written up (the server refuses it, and offering the form would be a trap).
const QUESTIONS = [
  { field: 'highlights', label: 'What went well', placeholder: 'Sold three laptops; the window display worked.' },
  { field: 'challenges', label: 'What got in the way', placeholder: 'The card machine was down on Thursday.' },
  { field: 'nextWeek', label: 'Next week', placeholder: 'Chase the delayed delivery; call the two leads.' },
]

const emptyWords = { highlights: '', challenges: '', nextWeek: '' }

function MyWeeklyReport({ week, hasStarted }) {
  const [report, setReport] = useState(null)
  const [words, setWords] = useState(emptyWords)
  const [isEditing, setIsEditing] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState(null)

  // One fetch, on mount. The page gives this component the week as its `key`, so picking
  // another week remounts it rather than re-running an effect here — which means there is no
  // "reset the form, we are on a different week now" to remember, and no setState in an
  // effect either (React's own advice: let a changed key do it).
  useEffect(() => {
    let ignore = false // see AuthContext for why
    getMyWeeklyReport({ week })
      .then((data) => {
        if (ignore) return
        setReport(data.report)
        setWords(data.report ? { ...emptyWords, ...pickWords(data.report) } : emptyWords)
        setIsEditing(false)
        setError(null)
      })
      .catch((err) => {
        if (!ignore) setError(err)
      })
      .finally(() => {
        if (!ignore) setIsLoading(false)
      })
    return () => {
      ignore = true
    }
    // No dependency on `week`: it is this component's KEY, so a new week is a new component.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const change = (field) => (event) => setWords((current) => ({ ...current, [field]: event.target.value }))

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError(null)
    setIsSaving(true)
    try {
      // The same three fields either way — the only difference is whether the week already
      // has a report, which is exactly what the server's "one per person per week" means.
      const saved = report ? await updateWeeklyReport(report.id, words) : await submitWeeklyReport({ week, ...words })
      setReport(saved)
      setIsEditing(false)
    } catch (err) {
      setError(err)
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) return <p className="row-muted">Loading your report…</p>

  // A week that hasn't started has nothing to say about it yet
  if (!hasStarted && !report) {
    return (
      <section className="card my-week">
        <h3 className="card-title">Your week in words</h3>
        <p className="row-muted">This week hasn’t started yet — there is nothing to write up.</p>
      </section>
    )
  }

  const isLocked = Boolean(report?.review)
  const showForm = !report || isEditing

  return (
    <section className="card my-week">
      <div className="card-head">
        <div>
          <h3 className="card-title">Your week in words</h3>
          <p className="card-subtitle">
            {report
              ? `Submitted ${timeAgo(report.createdAt)}${isLocked ? ` · reviewed by ${report.review.by.name}` : ' · waiting for a reply'}`
              : 'The numbers are above; this is the part only you can write.'}
          </p>
        </div>
        {/* Editable until somebody has replied to it: after that their comment would be
            answering words that are no longer there (the server refuses it too). */}
        {report && !isLocked && !isEditing && (
          <button className="btn btn-small" onClick={() => setIsEditing(true)}>
            Edit
          </button>
        )}
      </div>

      {showForm ? (
        <form className="form" onSubmit={handleSubmit}>
          {QUESTIONS.map((question) => (
            <FormField key={question.field} label={question.label} error={error?.errors?.[question.field]}>
              <textarea
                className="input"
                rows={3}
                maxLength={2000}
                value={words[question.field]}
                placeholder={question.placeholder}
                onChange={change(question.field)}
              />
            </FormField>
          ))}

          {/* A field error is shown under its own field; anything else (a week that has
              already been reported, a week that hasn't started) belongs here. */}
          {error && !QUESTIONS.some((question) => error.errors?.[question.field]) && (
            <div className="alert alert-error" role="alert">
              {error.message}
            </div>
          )}

          <div className="form-actions">
            {report && (
              <button type="button" className="btn" onClick={() => setIsEditing(false)}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={isSaving}>
              {isSaving ? 'Saving…' : report ? 'Save changes' : 'Submit report'}
            </button>
          </div>
        </form>
      ) : (
        <>
          {QUESTIONS.map((question) =>
            report[question.field] ? (
              <div className="my-week-part" key={question.field}>
                <h4 className="my-week-label">{question.label}</h4>
                <p className="report-text">{report[question.field]}</p>
              </div>
            ) : null,
          )}
          {QUESTIONS.every((question) => !report[question.field]) && <p className="row-muted">A quiet week — nothing written.</p>}

          {/* The manager's reply. This is the whole point of submitting anything, so it is
              shown as a reply rather than as a status badge. */}
          {isLocked && (
            <div className="my-week-reply">
              <h4 className="my-week-label">
                {report.review.by.name} replied <span className="row-muted">· {timeAgo(report.review.at)}</span>
              </h4>
              <p className="report-text">{report.review.comment || 'Read it — nothing to add.'}</p>
            </div>
          )}
        </>
      )}
    </section>
  )
}

// Only the three paragraphs, never the whole report: sending `status` or `review` back to a
// PATCH would be rejected, and copying them into the form state would be noise.
const pickWords = (report) => ({
  highlights: report.highlights,
  challenges: report.challenges,
  nextWeek: report.nextWeek,
})

export default MyWeeklyReport
