import { useEffect, useRef, useState } from 'react'

// Picks "nice" round numbers for the Y axis.
// Example: max 4210 → [0, 1000, 2000, 3000, 4000, 5000]
export function getNiceTicks(maxValue, tickCount = 5) {
  // A quiet period really does happen: pick a Friday with no orders, or a date
  // range in the future, and every value is 0. The maths below can't cope with
  // that (log10(0) is -Infinity, and the whole scale comes out as NaN, which
  // draws nothing at all), so that case is answered here instead: a 0-to-1
  // ruler, which is honest — the line sits flat on the floor.
  if (!Number.isFinite(maxValue) || maxValue <= 0) return [0, 1]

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

// ===== Which labels fit along the bottom? =====
// The Reports page can ask for 7 days or 90. At 90 there is no room to write
// every date, and labels that overlap are worse than no labels at all — so
// this works out how many to skip from the space actually available.
//
//   pickLabelIndices(90, 900) → every 5th day, plus the last one
//
// `minGap` is how many pixels one label needs to itself; 48 is about the width
// of "31 Oct" plus breathing room.
export function pickLabelIndices(count, innerWidth, minGap = 48) {
  if (count <= 0) return new Set()

  const perItem = innerWidth / count
  const step = Math.max(1, Math.ceil(minGap / Math.max(perItem, 1)))

  const indices = new Set()
  for (let i = 0; i < count; i += step) indices.add(i)

  // The last point is the one people look for ("where did we end up?"), so it
  // always gets a label — and if that would land too close to the one before
  // it, that one goes instead.
  const last = count - 1
  if (!indices.has(last)) {
    const previous = Math.max(...indices)
    if (last - previous < step) indices.delete(previous)
    indices.add(last)
  }
  return indices
}

// Long labels would either overlap their neighbours or stretch the chart, so
// they are cut short with a … and the full text stays in the tooltip.
//   truncateLabel('Wireless Mechanical Keyboard', 12) → 'Wireless Me…'
export function truncateLabel(text, max = 12) {
  const label = String(text ?? '')
  return label.length > max ? `${label.slice(0, max - 1)}…` : label
}

// ===== Straight lines, or a smooth curve? =====
// Joining the dots with straight segments is honest but jagged; a premium
// analytics chart draws a flowing curve instead.
//
// The curve used here is a Catmull-Rom spline rewritten as the cubic Béziers
// that SVG understands. Its one important property: it passes exactly THROUGH
// every data point. The shape between two points is invented, but no value is
// ever moved — which is the line a chart must not cross.
//
// `clamp` is the floor and ceiling of the drawing area. A curve through a deep
// valley likes to overshoot past its lowest point, which here would mean a
// revenue line dipping below zero; pinning the control points inside the box
// stops that.
//   points = [[x, y], [x, y], ...]   (already in pixels)
export function buildPath(points, { smooth = false, clamp } = {}) {
  if (points.length === 0) return ''
  const move = `M${points[0][0]},${points[0][1]}`
  if (points.length === 1) return move

  if (!smooth) {
    return move + points.slice(1).map(([x, y]) => ` L${x},${y}`).join('')
  }

  const limit = (y) => (clamp ? Math.min(Math.max(y, clamp[0]), clamp[1]) : y)
  const tension = 0.8 // 1 = a full Catmull-Rom curve; a little less is calmer

  let path = move
  for (let i = 0; i < points.length - 1; i += 1) {
    // The four points the curve for this one segment is worked out from: the
    // two ends, plus one neighbour on each side to say which way to lean.
    const [x0, y0] = points[i - 1] ?? points[i]
    const [x1, y1] = points[i]
    const [x2, y2] = points[i + 1]
    const [x3, y3] = points[i + 2] ?? points[i + 1]

    const c1x = x1 + ((x2 - x0) / 6) * tension
    const c1y = limit(y1 + ((y2 - y0) / 6) * tension)
    const c2x = x2 - ((x3 - x1) / 6) * tension
    const c2y = limit(y2 - ((y3 - y1) / 6) * tension)

    path += ` C${c1x},${c1y} ${c2x},${c2y} ${x2},${y2}`
  }
  return path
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
