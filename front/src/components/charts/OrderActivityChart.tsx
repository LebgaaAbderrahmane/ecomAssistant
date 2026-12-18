import { useMemo, useState } from 'react'
import { cn } from '../../lib/cn.js'
import type { DashboardOrderTrendPoint } from '../../api/types.js'

export interface OrderActivityChartProps {
  data: DashboardOrderTrendPoint[]
  title: string
  emptyLabel: string
  ariaLabel: string
  legend: { confirmed: string; pending: string; cancelled: string }
  tooltip: { created: string; confirmed: string; pending: string; cancelled: string }
  formatDate: (date: string) => string
  formatNumber: (value: number) => string
}

const VIEW_WIDTH = 720
const VIEW_HEIGHT = 248
const MARGIN = { top: 16, right: 12, bottom: 34, left: 38 }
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
  const barWidth = Math.min(26, Math.max(8, slotWidth * 0.58))
  const yFor = (value: number) => MARGIN.top + PLOT_HEIGHT - (value / yMax) * PLOT_HEIGHT
  const ticks = Array.from({ length: TICK_COUNT + 1 }, (_, index) => index * step)
  const labelEvery = series.length > 10 ? 2 : 1
  const active = activeIndex !== null ? series[activeIndex] : null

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

          {!isEmpty &&
            series.map((point, index) => {
              const x = MARGIN.left + index * slotWidth + (slotWidth - barWidth) / 2
              const createdRx = (point.created / yMax) * PLOT_HEIGHT
              const confirmedRx = (point.confirmed / yMax) * PLOT_HEIGHT
              const pendingRx = (point.pending / yMax) * PLOT_HEIGHT
              const cancelledRx = (point.cancelled / yMax) * PLOT_HEIGHT
              const baseY = MARGIN.top + PLOT_HEIGHT
              const confirmedY = baseY - confirmedRx
              const pendingY = confirmedY - pendingRx
              const cancelledY = pendingY - cancelledRx
              const activePoint = activeIndex === index
              return (
                <g key={point.date}>
                  {createdRx > 0 && (
                    <rect
                      x={x - 2}
                      y={baseY - createdRx}
                      width={barWidth + 4}
                      height={createdRx}
                      rx={3}
                      className="fill-surface-sunken"
                    />
                  )}
                  {confirmedRx > 0 && (
                    <rect
                      x={x}
                      y={confirmedY}
                      width={barWidth}
                      height={confirmedRx}
                      rx={Math.min(3, confirmedRx / 2)}
                      className="fill-brand-600"
                    />
                  )}
                  {pendingRx > 0 && (
                    <rect
                      x={x}
                      y={pendingY}
                      width={barWidth}
                      height={pendingRx}
                      className="fill-signal"
                    />
                  )}
                  {cancelledRx > 0 && (
                    <rect
                      x={x}
                      y={cancelledY}
                      width={barWidth}
                      height={cancelledRx}
                      rx={Math.min(3, cancelledRx / 2)}
                      className="fill-danger"
                    />
                  )}
                  <rect
                    x={MARGIN.left + index * slotWidth}
                    y={MARGIN.top}
                    width={slotWidth}
                    height={PLOT_HEIGHT}
                    fill="transparent"
                    tabIndex={0}
                    role="button"
                    aria-label={`${formatDate(point.date)} — ${tooltip.created}: ${formatNumber(point.created)}, ${tooltip.confirmed}: ${formatNumber(point.confirmed)}, ${tooltip.pending}: ${formatNumber(point.pending)}, ${tooltip.cancelled}: ${formatNumber(point.cancelled)}`}
                    className={cn(
                      'cursor-default outline-none',
                      activePoint && 'fill-ink/5',
                    )}
                    onMouseEnter={() => setActiveIndex(index)}
                    onFocus={() => setActiveIndex(index)}
                    onBlur={() => setActiveIndex(null)}
                  />
                  {(index % labelEvery === 0 || index === series.length - 1) && (
                    <text
                      x={MARGIN.left + index * slotWidth + slotWidth / 2}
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

          {isEmpty && (
            <text
              x={VIEW_WIDTH / 2}
              y={MARGIN.top + PLOT_HEIGHT / 2}
              textAnchor="middle"
              className="fill-ink-muted text-sm"
            >
              {emptyLabel}
            </text>
          )}
        </svg>

        {active && (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 min-w-36 rounded-card border border-line bg-surface p-2.5 text-xs text-ink shadow-pop"
            style={{
              left: `${(((activeIndex ?? 0) + 0.5) / Math.max(series.length, 1)) * 100}%`,
              transform: `translateX(-${(((activeIndex ?? 0) + 0.5) / Math.max(series.length, 1)) * 100}%)`,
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
                  <span className="size-2 rounded-full bg-brand-600" aria-hidden />
                  {tooltip.confirmed}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">{formatNumber(active.confirmed)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-ink-muted">
                  <span className="size-2 rounded-full bg-signal" aria-hidden />
                  {tooltip.pending}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">{formatNumber(active.pending)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-ink-muted">
                  <span className="size-2 rounded-full bg-danger" aria-hidden />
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
            <span className="size-2.5 rounded-sm bg-brand-600" aria-hidden />
            {legend.confirmed}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-signal" aria-hidden />
            {legend.pending}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-danger" aria-hidden />
            {legend.cancelled}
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
