import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { reviewWeeklyReport } from '../api/weeklyReports'

// A manager reading one colleague's week and replying to it (Phase 25).
//
// It shows the three paragraphs as they were written and takes one comment back. There is no
// "approve" or "reject" button on purpose: a weekly report is a conversation, not a form being
// processed, and a shop this size does not need a workflow with states in it.
//
// Like the other form pop-ups it calls the API itself and reports back through `onReviewed`,
// so the page that opened it does not have to know how reviewing works.
//
// Props: report, onReviewed(report), onClose()
function ReviewReportModal({ report, onReviewed, onClose }) {
  const [comment, setComment] = useState('')
  const [error, setError] = useState(null)
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError(null)
    setIsSaving(true)
    try {
      onReviewed(await reviewWeeklyReport(report.id, comment.trim()))
    } catch (err) {
      // A report somebody else has just reviewed answers 409, and one that left your team
      // answers 404 — both are shown as they are rather than guessed at.
      setError(err)
      setIsSaving(false)
    }
  }

  // The three questions, in the order they were asked. A paragraph nobody wrote is left out
  // rather than shown as an empty heading — a quiet week is allowed to be quiet.
  const written = [
    { label: 'What went well', text: report.highlights },
    { label: 'What got in the way', text: report.challenges },
    { label: 'Next week', text: report.nextWeek },
  ].filter((part) => part.text)

  return (
    <Modal title={`${report.author.name} · ${report.week}`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        {written.length === 0 ? (
          <p className="row-muted">Nothing was written for this week.</p>
        ) : (
          written.map((part) => (
            <section className="form-section" key={part.label}>
              <h4 className="card-title">{part.label}</h4>
              {/* `white-space: pre-line` in the CSS keeps the line breaks somebody typed */}
              <p className="report-text">{part.text}</p>
            </section>
          ))
        )}

        {/* Reviewed once, and only once: a second comment would quietly overwrite the first,
            and its author would never learn that it had gone. So a report that has already
            been replied to is opened to READ — the server answers 409 either way. */}
        {report.review ? (
          <section className="form-section">
            <h4 className="card-title">
              {report.review.by.name} replied
            </h4>
            <p className="report-text">{report.review.comment || 'Read it — nothing to add.'}</p>
          </section>
        ) : (
          <FormField label="Your reply" hint="They see this on their own weekly report, and the bell tells them it is there.">
            <textarea
              className="input"
              rows={4}
              value={comment}
              maxLength={2000}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Thanks — good week."
            />
          </FormField>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            {error.message}
          </div>
        )}

        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            {report.review ? 'Close' : 'Cancel'}
          </button>
          {!report.review && (
            <button type="submit" className="btn btn-primary" disabled={isSaving}>
              {isSaving ? 'Saving…' : 'Mark as reviewed'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  )
}

export default ReviewReportModal
