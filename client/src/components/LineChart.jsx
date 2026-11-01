import { useId, useState } from 'react'
import { getNiceTicks, pickLabelIndices, buildPath, formatCompact, formatFull, useContainerWidth } from './chartUtils'
import './Chart.css'

const PADDING = { top: 24, right: 18, bottom: 30, left: 48 }

// data = [{ label: 'Jan', value: 31200 }, ...]
//  - valueLabel: what the numbers ARE ("Revenue"), used in the tooltip and for screen readers
//  - formatValue: how to write one of them ("$1,240")
//  - height: the drawing area. The Reports page asks for a taller one, because a
//    month of daily figures has far more shape in it than twelve monthly ones.
//  - smooth: draw a flowing curve instead of straight segments. It still passes
//    through every real value (see buildPath) — only the path between two points
//    is invented. Pass false for data where the steps themselves are the point.
function LineChart({ data, valueLabel, formatValue = formatFull, height = 260, smooth = true }) {
  const [containerRef, width] = useContainerWidth()
  const [activeIndex, setActiveIndex] = useState(null) // which point the crosshair is on
  // Two charts on one page would otherwise both define a gradient called
  // "area-fill", and the second one would quietly win. useId gives this
  // instance a name of its own.
  // (React's ids look like ":r1:", and the colons upset url(#…) references in
  // some browsers, so they are taken out.)
  const gradientId = `line-area-${useId().replace(/:/g, '')}`

  const innerWidth = width - PADDING.left - PADDING.right
  const innerHeight = height - PADDING.top - PADDING.bottom

  const ticks = getNiceTicks(Math.max(...data.map((d) => d.value)))
  const maxTick = ticks[ticks.length - 1]

  // Convert data → pixel positions.
  //
  // One point is a real case (pick the same day for From and To on Reports), and
  // it used to divide by zero: data.length - 1 is 0, so every x came out as
  // Infinity and the chart drew nothing at all. A lone point sits in the middle.
  const isSinglePoint = data.length < 2
  const stepX = isSinglePoint ? innerWidth : innerWidth / (data.length - 1)
  const xScale = (i) => (isSinglePoint ? PADDING.left + innerWidth / 2 : PADDING.left + i * stepX)
  const yScale = (value) => PADDING.top + innerHeight - (value / maxTick) * innerHeight

  // Build the line. The curve is clamped to the drawing area so a deep valley
  // can't make it bulge below the zero line.
  const baseline = PADDING.top + innerHeight
  const points = data.map((d, i) => [xScale(i), yScale(d.value)])
  const linePath = buildPath(points, { smooth, clamp: [PADDING.top, baseline] })
  // Same line, but closed down to the bottom → the soft shaded area under it
  const areaPath = `${linePath} L${xScale(data.length - 1)},${baseline} L${xScale(0)},${baseline} Z`

  const lastIndex = data.length - 1
  // 90 dates will not fit along the bottom, so only some of them are written
  // (see pickLabelIndices — it works out how many to skip from the real width).
  const labelled = pickLabelIndices(data.length, innerWidth)

  // Mouse moves over the chart → snap to the nearest point
  const handlePointerMove = (event) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    // The layer starts half a step before the first point, so each point owns one full step
    const index = Math.floor(x / stepX)
    setActiveIndex(Math.max(0, Math.min(lastIndex, index)))
  }

  // Keyboard: ← and → move the crosshair
  const handleKeyDown = (event) => {
    if (event.key === 'ArrowRight') setActiveIndex((i) => Math.min(lastIndex, (i ?? -1) + 1))
    if (event.key === 'ArrowLeft') setActiveIndex((i) => Math.max(0, (i ?? lastIndex + 1) - 1))
  }

  const active = activeIndex !== null ? data[activeIndex] : null

  // No rows at all → say so, rather than drawing an empty grid
  if (data.length === 0) {
    return <p className="chart-empty">Nothing to chart for this period.</p>
  }

  return (
    <div className="chart" ref={containerRef} style={{ minHeight: height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Line chart of ${valueLabel}, from ${formatValue(data[0].value)} at ${data[0].label} to ${formatValue(data[lastIndex].value)} at ${data[lastIndex].label}.`}
        >
          {/* The wash under the line: the accent colour fading out downwards.
              One flat opacity all the way down makes the foot of the chart look
              muddy; fading it to nothing keeps the eye on the line itself. */}
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop className="chart-area-top" offset="0%" />
              <stop className="chart-area-bottom" offset="100%" />
            </linearGradient>
          </defs>

          {/* Grid lines + Y axis numbers */}
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="chart-grid" x1={PADDING.left} x2={width - PADDING.right} y1={yScale(tick)} y2={yScale(tick)} />
              <text className="chart-axis-label" x={PADDING.left - 10} y={yScale(tick)} textAnchor="end" dy="0.32em">
                {formatCompact(tick)}
              </text>
            </g>
          ))}

          {/* Dates / month names along the bottom */}
          {data.map(
            (d, i) =>
              labelled.has(i) && (
                <text
                  key={`${d.label}-${i}`}
                  className="chart-axis-label"
                  x={xScale(i)}
                  y={height - 8}
                  /* The first and last labels are pulled in towards the middle,
                     so neither can hang off the edge of the card. */
                  textAnchor={i === 0 && !isSinglePoint ? 'start' : i === lastIndex && !isSinglePoint ? 'end' : 'middle'}
                >
                  {d.label}
                </text>
              ),
          )}

          <path className="chart-area" d={areaPath} fill={`url(#${gradientId})`} />
          <path className="chart-line" d={linePath} />

          {/* Dot on the latest point, with its value written below-left of it
              (away from the line). While the mouse is on the chart the
              crosshair's tooltip says the same thing, so this steps aside
              rather than printing two numbers on top of each other. */}
          <circle className="chart-dot" cx={xScale(lastIndex)} cy={yScale(data[lastIndex].value)} r="4" />
          {!active && (
            <text
              className="chart-value-label"
              x={xScale(lastIndex) - 8}
              y={Math.min(yScale(data[lastIndex].value) + 20, baseline - 4)}
              textAnchor="end"
            >
              {formatValue(data[lastIndex].value)}
            </text>
          )}

          {/* Crosshair: vertical line + dot on the hovered point */}
          {active && (
            <g>
              <line className="chart-crosshair" x1={xScale(activeIndex)} x2={xScale(activeIndex)} y1={PADDING.top} y2={baseline} />
              <circle className="chart-dot is-active" cx={xScale(activeIndex)} cy={yScale(active.value)} r="5" />
            </g>
          )}

          {/* Invisible layer on top that listens to the mouse / keyboard */}
          <rect
            className="chart-hit-area"
            x={PADDING.left - stepX / 2}
            y={PADDING.top}
            width={innerWidth + stepX}
            height={innerHeight}
            tabIndex={0}
            aria-label={`${valueLabel} chart. Use the left and right arrow keys to read each point.`}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setActiveIndex(null)}
            onFocus={() => setActiveIndex(lastIndex)}
            onBlur={() => setActiveIndex(null)}
            onKeyDown={handleKeyDown}
          />
        </svg>
      )}

      {active && (
        <div
          className="chart-tooltip"
          role="status"
          style={{
            left: Math.min(Math.max(xScale(activeIndex), 70), Math.max(width - 70, 70)),
            // Never let the tooltip climb out through the top of the chart
            top: Math.max(yScale(active.value) - 14, 34),
          }}
        >
          <strong>{formatValue(active.value)}</strong>
          <span>
            {active.label} · {valueLabel}
          </span>
        </div>
      )}
    </div>
  )
}

export default LineChart
