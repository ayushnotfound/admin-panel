import { useState } from 'react'
import { getNiceTicks, formatCompact, formatFull, useContainerWidth } from './chartUtils'
import './Chart.css'

const HEIGHT = 260
const PADDING = { top: 24, right: 16, bottom: 28, left: 44 }

// data = [{ label: 'Jan', value: 31200 }, ...]
function LineChart({ data, valueLabel, formatValue = formatFull }) {
  const [containerRef, width] = useContainerWidth()
  const [activeIndex, setActiveIndex] = useState(null) // which month the crosshair is on

  const innerWidth = width - PADDING.left - PADDING.right
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom

  const ticks = getNiceTicks(Math.max(...data.map((d) => d.value)))
  const maxTick = ticks[ticks.length - 1]

  // Convert data → pixel positions
  const stepX = innerWidth / (data.length - 1) // distance between two months
  const xScale = (i) => PADDING.left + i * stepX
  const yScale = (value) => PADDING.top + innerHeight - (value / maxTick) * innerHeight

  // Build the line: "M x0,y0 L x1,y1 L x2,y2 ..."
  const points = data.map((d, i) => `${xScale(i)},${yScale(d.value)}`)
  const linePath = `M${points.join(' L')}`
  // Same line, but closed down to the bottom → the soft shaded area under it
  const baseline = PADDING.top + innerHeight
  const areaPath = `${linePath} L${xScale(data.length - 1)},${baseline} L${xScale(0)},${baseline} Z`

  const lastIndex = data.length - 1
  const showEveryLabel = stepX >= 32

  // Mouse moves over the chart → snap to the nearest month
  const handlePointerMove = (event) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    // The layer starts half a step before Jan, so each month owns one full step
    const index = Math.floor(x / stepX)
    setActiveIndex(Math.max(0, Math.min(lastIndex, index)))
  }

  // Keyboard: ← and → move the crosshair
  const handleKeyDown = (event) => {
    if (event.key === 'ArrowRight') setActiveIndex((i) => Math.min(lastIndex, (i ?? -1) + 1))
    if (event.key === 'ArrowLeft') setActiveIndex((i) => Math.max(0, (i ?? lastIndex + 1) - 1))
  }

  const active = activeIndex !== null ? data[activeIndex] : null

  return (
    <div className="chart" ref={containerRef}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Line chart of ${valueLabel} per month, from ${formatValue(data[0].value)} in ${data[0].label} to ${formatValue(data[lastIndex].value)} in ${data[lastIndex].label}.`}
        >
          {/* Grid lines + Y axis numbers */}
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="chart-grid" x1={PADDING.left} x2={width - PADDING.right} y1={yScale(tick)} y2={yScale(tick)} />
              <text className="chart-axis-label" x={PADDING.left - 8} y={yScale(tick)} textAnchor="end" dy="0.32em">
                {formatCompact(tick)}
              </text>
            </g>
          ))}

          {/* Month names */}
          {data.map(
            (d, i) =>
              (showEveryLabel || i % 2 === 0) && (
                <text key={d.label} className="chart-axis-label" x={xScale(i)} y={HEIGHT - 8} textAnchor="middle">
                  {d.label}
                </text>
              ),
          )}

          <path className="chart-area" d={areaPath} />
          <path className="chart-line" d={linePath} />

          {/* Dot + value on the latest month (label sits below-left, away from the line) */}
          <circle className="chart-dot" cx={xScale(lastIndex)} cy={yScale(data[lastIndex].value)} r="4" />
          <text className="chart-value-label" x={xScale(lastIndex) - 8} y={yScale(data[lastIndex].value) + 20} textAnchor="end">
            {formatValue(data[lastIndex].value)}
          </text>

          {/* Crosshair: vertical line + dot on the hovered month */}
          {active && (
            <g>
              <line className="chart-crosshair" x1={xScale(activeIndex)} x2={xScale(activeIndex)} y1={PADDING.top} y2={baseline} />
              <circle className="chart-dot" cx={xScale(activeIndex)} cy={yScale(active.value)} r="5" />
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
            aria-label={`${valueLabel} chart. Use left and right arrow keys to read each month.`}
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
            left: Math.min(Math.max(xScale(activeIndex), 60), width - 60),
            top: yScale(active.value) - 14,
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
