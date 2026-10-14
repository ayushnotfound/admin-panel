import { useState } from 'react'
import './TemporaryPassword.css'

// Shows a temporary password (after adding a user or resetting a password), with a Copy button.
// The server never stores it in readable form, so this is the ONLY time anyone can see it.
function TemporaryPassword({ password }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(password)
      setCopied(true)
    } catch {
      // The browser refused (rare) — the text can still be selected and copied by hand
    }
  }

  return (
    <div className="temp-password" role="status">
      <p className="temp-password-label">Temporary password</p>
      <div className="temp-password-row">
        <code className="temp-password-value">{password}</code>
        <button type="button" className="btn btn-small" onClick={handleCopy}>
          {copied ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
      <p className="temp-password-hint">
        Give it to them privately (in person or a direct message). It won't be shown again, and they'll choose
        their own password when they first log in.
      </p>
    </div>
  )
}

export default TemporaryPassword
