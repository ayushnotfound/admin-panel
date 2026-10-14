import { useState } from 'react'
import { getNiceTicks, formatCompact, formatFull, useContainerWidth } from './chartUtils'
import './Chart.css'

const HEIGHT = 260
// Empty space around the drawing area (for axis labels)
const PADDING = { top: 24, right: 8, bottom: 28, left: 44 }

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
function BarChart({ data, valueLabel, formatValue = formatFull }) {
  const [containerRef, width] = useContainerWidth()
  const [activeIndex, setActiveIndex] = useState(null) // which bar is hovered

  // Size of the area where bars are drawn
  const innerWidth = width - PADDING.left - PADDING.right
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom

  // Y axis: convert a value (e.g. 3000) into a pixel position
  const maxValue = Math.max(...data.map((d) => d.value))
  const ticks = getNiceTicks(maxValue)
  const maxTick = ticks[ticks.length - 1]
  const yScale = (value) => PADDING.top + innerHeight - (value / maxTick) * innerHeight

  // X axis: each month gets an equal "slot"; the bar sits in the middle of it
  const slotWidth = innerWidth / data.length
  const barWidth = Math.min(24, slotWidth * 0.6)
  const slotCenter = (i) => PADDING.left + slotWidth * i + slotWidth / 2

  // Only label the tallest bar (labelling every bar is too noisy)
  const maxIndex = data.findIndex((d) => d.value === maxValue)
  // On narrow screens, show every other month name so they don't overlap
  const showEveryLabel = slotWidth >= 32

  const active = activeIndex !== null ? data[activeIndex] : null

  return (
    <div className="chart" ref={containerRef}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Bar chart of ${valueLabel} per month. Highest: ${data[maxIndex].label}, ${formatValue(data[maxIndex].value)}.`}
        >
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
              <text className="chart-axis-label" x={PADDING.left - 8} y={yScale(tick)} textAnchor="end" dy="0.32em">
                {formatCompact(tick)}
              </text>
            </g>
          ))}

          {data.map((d, i) => {
            const barHeight = PADDING.top + innerHeight - yScale(d.value)
            const x = slotCenter(i) - barWidth / 2

            return (
              <g key={d.label}>
                <path
                  className={i === activeIndex ? 'chart-bar is-active' : 'chart-bar'}
                  d={barPath(x, yScale(d.value), barWidth, barHeight, 4)}
                />

                {/* Month name under the bar */}
                {(showEveryLabel || i % 2 === 0) && (
                  <text className="chart-axis-label" x={slotCenter(i)} y={HEIGHT - 8} textAnchor="middle">
                    {d.label}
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
        </svg>
      )}

      {/* Tooltip (normal HTML on top of the SVG) */}
      {active && (
        <div
          className="chart-tooltip"
          style={{
            // keep the tooltip inside the chart near the left/right edges
            left: Math.min(Math.max(slotCenter(activeIndex), 60), width - 60),
            top: yScale(active.value) - 10,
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
