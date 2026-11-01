import { useId, useState } from 'react'
import {
  getNiceTicks,
  pickLabelIndices,
  truncateLabel,
  formatCompact,
  formatFull,
  useContainerWidth,
} from './chartUtils'
import './Chart.css'

// Empty space around the drawing area (for axis labels)
const PADDING = { top: 24, right: 8, bottom: 30, left: 48 }

// Draws a bar with rounded top corners and a flat bottom.
// SVG "path" commands: M = move, V = vertical line, H = horizontal line, Q = curve.
function barPath(x, y, width, height, radius) {
  const r = Math.min(radius, height, width / 2)
  return `M${x},${y + height}
          V${y + r} Q${x},${y} ${x + r},${y}
          H${x + width - r} Q${x + width},${y} ${x + width},${y + r}
          V${y + height} Z`
}

// data = [{ label: 'Jan', value: 2400 }, ...]
//  - height: the drawing area (the Reports page uses a shorter one next to its table)
function BarChart({ data, valueLabel, formatValue = formatFull, height = 260 }) {
  const [containerRef, width] = useContainerWidth()
  const [activeIndex, setActiveIndex] = useState(null) // which bar is hovered
  // Each chart needs its own gradient name, or two charts on one page would
  // define the same one and the second would quietly win. (React's ids look
  // like ":r1:", and the colons upset url(#…), so they are taken out.)
  const gradientId = `bar-fill-${useId().replace(/:/g, '')}`

  // Size of the area where bars are drawn
  const innerWidth = width - PADDING.left - PADDING.right
  const innerHeight = height - PADDING.top - PADDING.bottom

  // Y axis: convert a value (e.g. 3000) into a pixel position
  const maxValue = Math.max(...data.map((d) => d.value))
  const ticks = getNiceTicks(maxValue)
  const maxTick = ticks[ticks.length - 1]
  const yScale = (value) => PADDING.top + innerHeight - (value / maxTick) * innerHeight

  // X axis: each item gets an equal "slot"; the bar sits in the middle of it.
  //
  // The bar is a share of its slot rather than a fixed width, so five products
  // give five broad bars and twelve months give twelve narrow ones — without
  // either turning into pencil lines or into one solid block. The cap stops a
  // chart of two bars from looking like a pair of doors.
  const slotWidth = innerWidth / data.length
  const barWidth = Math.max(8, Math.min(48, slotWidth * 0.6))
  const slotCenter = (i) => PADDING.left + slotWidth * i + slotWidth / 2

  // Only label the tallest bar (labelling every bar is too noisy)
  const maxIndex = data.findIndex((d) => d.value === maxValue)
  // Which names fit along the bottom, worked out from the real width
  const labelled = pickLabelIndices(data.length, innerWidth, 56)
  // How many letters fit under one bar: roughly one per 7px at this font size
  const labelChars = Math.max(4, Math.floor(slotWidth / 7))

  const active = activeIndex !== null ? data[activeIndex] : null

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
          aria-label={`Bar chart of ${valueLabel}. Highest: ${data[maxIndex].label}, ${formatValue(data[maxIndex].value)}.`}
        >
          {/* Every bar is painted with this one gradient: brighter violet at
              the top, deeper violet at the foot. Light appears to come from
              above, which is what stops a flat block of colour looking like a
              sticker. x1/y1 → x2/y2 run top-to-bottom. */}
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop className="chart-bar-top" offset="0%" />
              <stop className="chart-bar-bottom" offset="100%" />
            </linearGradient>
          </defs>
          {/* Horizontal grid lines + Y axis numbers */}
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                className="chart-grid"
                x1={PADDING.left}
                x2={width - PADDING.right}
                y1={yScale(tick)}
                y2={yScale(tick)}
              />
              <text className="chart-axis-label" x={PADDING.left - 10} y={yScale(tick)} textAnchor="end" dy="0.32em">
                {formatCompact(tick)}
              </text>
            </g>
          ))}

          {/* While one bar is hovered the others fade back, so the one you are
              reading is the brightest thing in the card. The class goes on the
              group, so it is one decision instead of one per bar. */}
          <g className={active ? 'chart-bars is-hovering' : 'chart-bars'}>
            {data.map((d, i) => {
              const barHeight = PADDING.top + innerHeight - yScale(d.value)
              const x = slotCenter(i) - barWidth / 2

              return (
                <g key={`${d.label}-${i}`}>
                  <path
                    className={i === activeIndex ? 'chart-bar is-active' : 'chart-bar'}
                    fill={`url(#${gradientId})`}
                    d={barPath(x, yScale(d.value), barWidth, barHeight, 6)}
                  />

                  {/* The name under the bar, shortened if the slot is narrow.
                      The full name is always in the tooltip. */}
                  {labelled.has(i) && (
                    <text className="chart-axis-label" x={slotCenter(i)} y={height - 8} textAnchor="middle">
                      {truncateLabel(d.label, labelChars)}
                    </text>
                  )}

                  {/* Value label on the tallest bar only */}
                  {i === maxIndex && (
                    <text className="chart-value-label" x={slotCenter(i)} y={yScale(d.value) - 8} textAnchor="middle">
                      {formatValue(d.value)}
                    </text>
                  )}

                  {/* Invisible, full-height box = easy target for mouse & keyboard */}
                  <rect
                    className="chart-hit-area"
                    x={PADDING.left + slotWidth * i}
                    y={PADDING.top}
                    width={slotWidth}
                    height={innerHeight}
                    tabIndex={0}
                    aria-label={`${d.label}: ${formatValue(d.value)} ${valueLabel}`}
                    onPointerEnter={() => setActiveIndex(i)}
                    onPointerLeave={() => setActiveIndex(null)}
                    onFocus={() => setActiveIndex(i)}
                    onBlur={() => setActiveIndex(null)}
                  />
                </g>
              )
            })}
          </g>
        </svg>
      )}

      {/* Tooltip (normal HTML on top of the SVG) */}
      {active && (
        <div
          className="chart-tooltip"
          role="status"
          style={{
            // keep the tooltip inside the chart near the left/right edges
            left: Math.min(Math.max(slotCenter(activeIndex), 70), Math.max(width - 70, 70)),
            top: Math.max(yScale(active.value) - 10, 34),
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

export default BarChart
