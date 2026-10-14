import { useEffect, useRef, useState } from 'react'

// Picks "nice" round numbers for the Y axis.
// Example: max 4210 → [0, 1000, 2000, 3000, 4000, 5000]
export function getNiceTicks(maxValue, tickCount = 5) {
  const rawStep = maxValue / tickCount // 842
  const magnitude = 10 ** Math.floor(Math.log10(rawStep)) // 100
  const normalized = rawStep / magnitude // 8.42

  // Round the step up to 1, 2, 5 or 10 (× magnitude)
  let niceStep = 10
  if (normalized <= 1) niceStep = 1
  else if (normalized <= 2) niceStep = 2
  else if (normalized <= 5) niceStep = 5

  const step = niceStep * magnitude // 1000
  const niceMax = Math.ceil(maxValue / step) * step // 5000

  const ticks = []
  for (let value = 0; value <= niceMax; value += step) {
    ticks.push(value)
  }
  return ticks
}

// Short axis labels: 5000 → "5K", 60000 → "60K"
export const formatCompact = (value) =>
  new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value)

// Full labels for tooltips: 4210 → "4,210"
export const formatFull = (value) => new Intl.NumberFormat('en-US').format(value)

// Custom hook: measures how wide a box is, and updates when the window resizes.
// Charts need this so they can draw at the real pixel size (text stays readable).
export function useContainerWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    // ResizeObserver = browser tool that tells us when an element changes size
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width)
    })
    observer.observe(ref.current)

    // Cleanup: stop watching when the component is removed
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}
