import { useState } from 'react'
import { useAuth } from '../context/AuthContext'

// A "Download CSV" button for a list page. It sends the SAME filters the list is showing,
// so what you see is what you get (server/API.md, section 13).
//
//   <ExportButton download={downloadOrdersCsv} params={{ status, from, to }} />
//
// It shows nothing at all without the `export_data` permission — a CSV holds hundreds of
// people's details in one file that leaves the building, so not everyone may take one.
// (The server checks again and answers 403.)
function ExportButton({ download, params, label = 'Export CSV' }) {
  const { can } = useAuth()
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState('')

  if (!can('export_data')) return null

  const handleClick = async () => {
    setError('')
    setIsBusy(true)
    try {
      await download(params)
    } catch (err) {
      setError(err.message)
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <>
      <button className="btn btn-small" onClick={handleClick} disabled={isBusy} title="Download what this list is showing">
        {isBusy ? 'Preparing…' : label}
      </button>
      {/* role="alert" so a screen reader announces a failed download */}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  )
}

export default ExportButton
