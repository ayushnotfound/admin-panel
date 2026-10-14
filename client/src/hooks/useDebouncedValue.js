import { useEffect, useState } from 'react'

// Gives back `value`, but only once it has stopped changing for `delay` milliseconds.
// Typing "ava" quickly → ONE search for "ava", instead of three ("a", "av", "ava").
// Like a lift that waits a moment for more people before closing its doors.
export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    // `value` changed again before the time was up → cancel and start the wait over
    return () => clearTimeout(timer)
  }, [value, delay])

  return debounced
}
