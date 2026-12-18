import { useMemo } from 'react'
import { cn } from '../../lib/cn.js'
import type { DashboardStatusCount, OrderStatus } from '../../api/types.js'

export interface StatusBreakdownChartProps {
  data: DashboardStatusCount[]
  ariaLabel: string
  emptyLabel: string
  totalLabel: string
  statusLabel: (status: OrderStatus) => string
  formatNumber: (value: number) => string
}

const SIZE = 180
const RADIUS = 66
const STROKE = 18
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const CENTER = SIZE / 2

const statusStyles: Record<OrderStatus, { stroke: string; dot: string }> = {
  PENDING: { stroke: 'stroke-chart-pending', dot: 'bg-chart-pending' },
  CONFIRMED: { stroke: 'stroke-chart-confirmed', dot: 'bg-chart-confirmed' },
  SHIPPED: { stroke: 'stroke-chart-shipped', dot: 'bg-chart-shipped' },
  DELIVERED: { stroke: 'stroke-chart-delivered', dot: 'bg-chart-delivered' },
  CANCELLED: { stroke: 'stroke-chart-cancelled', dot: 'bg-chart-cancelled' },
}

function percent(value: number, total: number, formatNumber: (value: number) => string) {
  if (total <= 0) return '0%'
  const rounded = Math.round((value / total) * 100)
  return `${formatNumber(rounded)}%`
}

export function StatusBreakdownChart({
  data,
  ariaLabel,
  emptyLabel,
  totalLabel,
  statusLabel,
  formatNumber,
}: StatusBreakdownChartProps) {
  const total = useMemo(() => data.reduce((sum, item) => sum + item.count, 0), [data])
  let offset = 0

  return (
    <figure className="m-0" aria-label={ariaLabel}>
      {total === 0 ? (
        <p className="py-10 text-center text-sm text-ink-muted">{emptyLabel}</p>
      ) : (
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center lg:flex-col xl:flex-row">
          <div className="relative shrink-0" dir="ltr">
            <svg
              role="img"
              aria-label={ariaLabel}
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              className="size-40"
            >
              <circle
                cx={CENTER}
                cy={CENTER}
                r={RADIUS}
                fill="none"
                strokeWidth={STROKE}
                className="stroke-surface-sunken"
              />
              <g transform={`rotate(-90 ${CENTER} ${CENTER})`}>
                {data.map((item) => {
                  if (item.count <= 0) return null
                  const fraction = item.count / total
                  const dash = fraction * CIRCUMFERENCE
                  const segmentOffset = -offset * CIRCUMFERENCE
                  offset += fraction
                  return (
                    <circle
                      key={item.status}
                      cx={CENTER}
                      cy={CENTER}
                      r={RADIUS}
                      fill="none"
                      strokeWidth={STROKE}
                      strokeDasharray={`${dash} ${CIRCUMFERENCE - dash}`}
                      strokeDashoffset={segmentOffset}
                      className={cn(statusStyles[item.status]?.stroke ?? 'stroke-ink-faint')}
                    >
                      <title>{`${statusLabel(item.status)}: ${formatNumber(item.count)} (${percent(item.count, total, formatNumber)})`}</title>
                    </circle>
                  )
                })}
              </g>
              <text
                x={CENTER}
                y={CENTER - 2}
                textAnchor="middle"
                className="fill-ink font-mono text-2xl font-semibold"
              >
                {formatNumber(total)}
              </text>
              <text
                x={CENTER}
                y={CENTER + 16}
                textAnchor="middle"
                className="fill-ink-muted text-[11px]"
              >
                {totalLabel}
              </text>
            </svg>
          </div>

          <ul className="w-full min-w-0 flex-1 space-y-2.5">
            {data.map((item) => {
              const style = statusStyles[item.status]
              return (
                <li key={item.status} className="flex items-center gap-2.5 text-sm">
                  <span
                    className={cn('size-2.5 shrink-0 rounded-full', style?.dot ?? 'bg-ink-faint')}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-ink">{statusLabel(item.status)}</span>
                  <span className="font-mono text-xs tabular-nums text-ink-muted">
                    {formatNumber(item.count)}
                  </span>
                  <span className="w-10 text-end font-mono text-xs tabular-nums text-ink-faint">
                    {percent(item.count, total, formatNumber)}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </figure>
  )
}
