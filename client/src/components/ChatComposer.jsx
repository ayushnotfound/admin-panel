import { useEffect, useRef, useState } from 'react'

// The box you type in.
//
// It owns two things worth explaining: the typing signal (throttled, so a fast typist sends
// a handful of events rather than one per key) and Enter-to-send with Shift+Enter for a new
// line, which is what every messaging app does and what everybody's fingers expect.

// Don't tell the server "still typing" more often than this
const TYPING_EVERY_MS = 2500

function ChatComposer({ onSend, onTypingStart, onTypingStop, disabled, placeholder }) {
  const [text, setText] = useState('')
  const [isSending, setIsSending] = useState(false)
  const lastTypingAt = useRef(0)
  const inputRef = useRef(null)

  // Tell the server we stopped typing when this conversation is left mid-sentence
  useEffect(() => () => onTypingStop(), [onTypingStop])

  const handleChange = (event) => {
    setText(event.target.value)

    if (event.target.value.trim() === '') {
      onTypingStop()
      lastTypingAt.current = 0
      return
    }

    // Throttled: one event every few seconds while the keys keep moving. The server has its
    // own timeout that stops the indicator if we go quiet, so missing the last one is safe.
    const now = Date.now()
    if (now - lastTypingAt.current > TYPING_EVERY_MS) {
      lastTypingAt.current = now
      onTypingStart()
    }
  }

  const send = async () => {
    const body = text.trim()
    if (!body || isSending) return

    // Cleared straight away rather than after the server answers: the message is already
    // on screen (the page adds it optimistically), and a box that stays full for half a
    // second feels broken.
    setText('')
    lastTypingAt.current = 0
    onTypingStop()
    setIsSending(true)
    try {
      await onSend(body)
    } finally {
      setIsSending(false)
      inputRef.current?.focus()
    }
  }

  const handleKeyDown = (event) => {
    // Enter sends; Shift+Enter is a new line. On a phone the on-screen keyboard's Enter is
    // a new line too, which is why the Send button is always there.
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return (
    <form
      className="chat-composer"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <textarea
        ref={inputRef}
        className="input chat-composer-input"
        rows={1}
        value={text}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={onTypingStop}
        disabled={disabled}
        placeholder={placeholder ?? 'Write a message…'}
        aria-label="Write a message"
        maxLength={4000}
      />
      <button type="submit" className="btn btn-primary chat-send" disabled={disabled || !text.trim()}>
        Send
      </button>
    </form>
  )
}

export default ChatComposer
