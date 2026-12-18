import { useMemo, useState } from 'react'
import { cn } from '../../lib/cn.js'
import type { DashboardOrderTrendPoint } from '../../api/types.js'

export interface OrderActivityChartProps {
  data: DashboardOrderTrendPoint[]
  title: string
  emptyLabel: string
  ariaLabel: string
  legend: { received: string; confirmed: string }
  tooltip: { created: string; confirmed: string; pending: string; cancelled: string }
  formatDate: (date: string) => string
  formatNumber: (value: number) => string
}

const VIEW_WIDTH = 720
const VIEW_HEIGHT = 248
const MARGIN = { top: 16, right: 16, bottom: 34, left: 38 }
const PLOT_WIDTH = VIEW_WIDTH - MARGIN.left - MARGIN.right
const PLOT_HEIGHT = VIEW_HEIGHT - MARGIN.top - MARGIN.bottom
const TICK_COUNT = 4

function niceScale(maxValue: number) {
  const max = Math.max(1, maxValue)
  const step = max <= TICK_COUNT ? 1 : Math.ceil(max / TICK_COUNT)
  return { step, max: step * TICK_COUNT }
}

export function OrderActivityChart({
  data,
  title,
  emptyLabel,
  ariaLabel,
  legend,
  tooltip,
  formatDate,
  formatNumber,
}: OrderActivityChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)

  const series = useMemo(
    () =>
      data.map((point) => {
        const pending = Math.max(0, point.created - point.confirmed - point.cancelled)
        return { ...point, pending }
      }),
    [data],
  )

  const maxCreated = Math.max(0, ...series.map((point) => point.created))
  const { step, max: yMax } = niceScale(maxCreated)
  const isEmpty = series.length === 0 || maxCreated === 0
  const slotWidth = series.length > 0 ? PLOT_WIDTH / series.length : PLOT_WIDTH
  const xFor = (index: number) => MARGIN.left + (index + 0.5) * slotWidth
  const baseY = MARGIN.top + PLOT_HEIGHT
  const yFor = (value: number) => baseY - (value / yMax) * PLOT_HEIGHT
  const ticks = Array.from({ length: TICK_COUNT + 1 }, (_, index) => index * step)
  const labelEvery = series.length > 10 ? 2 : 1
  const active = activeIndex !== null ? series[activeIndex] : null

  const receivedPoints = series.map((point, index) => `${xFor(index)},${yFor(point.created)}`).join(' ')
  const confirmedPoints = series.map((point, index) => `${xFor(index)},${yFor(point.confirmed)}`).join(' ')
  const confirmedArea =
    series.length > 0
      ? `polygon(${xFor(0)},${baseY} ${confirmedPoints
          .split(' ')
          .join(' ')} ${xFor(series.length - 1)},${baseY})`
      : ''

  return (
    <figure className="m-0">
      <div className="relative" dir="ltr">
        <svg
          role="img"
          aria-label={ariaLabel}
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          className="h-auto w-full"
          onMouseLeave={() => setActiveIndex(null)}
        >
          {ticks.map((tick) => {
            const y = yFor(tick)
            return (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  x2={VIEW_WIDTH - MARGIN.right}
                  y1={y}
                  y2={y}
                  className="stroke-line"
                  strokeWidth={1}
                  strokeDasharray={tick === 0 ? undefined : '3 5'}
                />
                <text
                  x={MARGIN.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-ink-faint font-mono text-xs"
                >
                  {formatNumber(tick)}
                </text>
              </g>
            )
          })}

          {!isEmpty && (
            <>
              {confirmedArea && (
                <polygon points={confirmedArea} className="fill-chart-confirmed/10" />
              )}
              <polyline
                points={receivedPoints}
                fill="none"
                className="stroke-chart-received"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <polyline
                points={confirmedPoints}
                fill="none"
                className="stroke-chart-confirmed"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {activeIndex !== null && (
                <line
                  x1={xFor(activeIndex)}
                  x2={xFor(activeIndex)}
                  y1={MARGIN.top}
                  y2={baseY}
                  className="stroke-line-strong"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              )}

              {series.map((point, index) => {
                const activePoint = activeIndex === index
                return (
                  <g key={point.date}>
                    <circle
                      cx={xFor(index)}
                      cy={yFor(point.created)}
                      r={activePoint ? 3.5 : 2}
                      className="fill-chart-received"
                    />
                    <circle
                      cx={xFor(index)}
                      cy={yFor(point.confirmed)}
                      r={activePoint ? 4 : 2.5}
                      className="fill-chart-confirmed"
                    />
                    <rect
                      x={MARGIN.left + index * slotWidth}
                      y={MARGIN.top}
                      width={slotWidth}
                      height={PLOT_HEIGHT}
                      fill="transparent"
                      tabIndex={0}
                      role="button"
                      aria-label={`${formatDate(point.date)} — ${tooltip.created}: ${formatNumber(point.created)}, ${tooltip.confirmed}: ${formatNumber(point.confirmed)}, ${tooltip.pending}: ${formatNumber(point.pending)}, ${tooltip.cancelled}: ${formatNumber(point.cancelled)}`}
                      className={cn('cursor-default outline-none', activePoint && 'fill-ink/5')}
                      onMouseEnter={() => setActiveIndex(index)}
                      onFocus={() => setActiveIndex(index)}
                      onBlur={() => setActiveIndex(null)}
                    />
                    {(index % labelEvery === 0 || index === series.length - 1) && (
                      <text
                        x={xFor(index)}
                        y={VIEW_HEIGHT - 10}
                        textAnchor="middle"
                        className="fill-ink-faint font-mono text-xs"
                      >
                        {formatDate(point.date)}
                      </text>
                    )}
                  </g>
                )
              })}
            </>
          )}

          {isEmpty && (
            <>
              <line
                x1={MARGIN.left}
                x2={VIEW_WIDTH - MARGIN.right}
                y1={baseY}
                y2={baseY}
                className="stroke-line"
                strokeWidth={1}
              />
              <text
                x={VIEW_WIDTH / 2}
                y={MARGIN.top + PLOT_HEIGHT / 2}
                textAnchor="middle"
                className="fill-ink-muted text-sm"
              >
                {emptyLabel}
              </text>
            </>
          )}
        </svg>

        {active && (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 min-w-36 rounded-card border border-line bg-surface p-2.5 text-xs text-ink shadow-pop"
            style={{
              left: `${Math.min(88, Math.max(12, ((MARGIN.left + ((activeIndex ?? 0) + 0.5) * slotWidth) / VIEW_WIDTH) * 100))}%`,
              transform: 'translateX(-50%)',
            }}
          >
            <p className="mb-1.5 text-xs font-semibold text-ink">{formatDate(active.date)}</p>
            <dl className="space-y-0.5">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-ink-muted">{tooltip.created}</dt>
                <dd className="font-mono font-semibold tabular-nums">{formatNumber(active.created)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-ink-muted">
                  <span className="size-2 rounded-full bg-chart-confirmed" aria-hidden />
                  {tooltip.confirmed}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">{formatNumber(active.confirmed)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-ink-muted">
                  <span className="size-2 rounded-full bg-chart-pending" aria-hidden />
                  {tooltip.pending}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">{formatNumber(active.pending)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-ink-muted">
                  <span className="size-2 rounded-full bg-chart-cancelled" aria-hidden />
                  {tooltip.cancelled}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">{formatNumber(active.cancelled)}</dd>
              </div>
            </dl>
          </div>
        )}
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
        <span className="sr-only">{title}</span>
        <span className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-chart-received" aria-hidden />
            {legend.received}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-chart-confirmed" aria-hidden />
            {legend.confirmed}
          </span>
        </span>
      </figcaption>

      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col">{tooltip.created}</th>
            <th scope="col">{tooltip.confirmed}</th>
            <th scope="col">{tooltip.pending}</th>
            <th scope="col">{tooltip.cancelled}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatDate(point.date)}</th>
              <td>{formatNumber(point.created)}</td>
              <td>{formatNumber(point.confirmed)}</td>
              <td>{formatNumber(point.pending)}</td>
              <td>{formatNumber(point.cancelled)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
