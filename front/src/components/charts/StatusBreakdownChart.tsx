import { useMemo } from 'react'
import { Cell, Pie, PieChart, Tooltip } from 'recharts'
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

const statusColors: Record<OrderStatus, string> = {
  PENDING: 'rgb(var(--chart-pending))',
  CONFIRMED: 'rgb(var(--chart-confirmed))',
  SHIPPED: 'rgb(var(--chart-shipped))',
  DELIVERED: 'rgb(var(--chart-delivered))',
  CANCELLED: 'rgb(var(--chart-cancelled))',
}

function percent(value: number, total: number, formatNumber: (value: number) => string) {
  if (total <= 0) return '0%'
  return `${formatNumber(Math.round((value / total) * 100))}%`
}

function StatusTooltip({
  active,
  payload,
  total,
  statusLabel,
  formatNumber,
}: {
  active?: boolean
  payload?: Array<{ payload?: DashboardStatusCount }>
  total: number
  statusLabel: (status: OrderStatus) => string
  formatNumber: (value: number) => string
}) {
  const item = active ? payload?.[0]?.payload : undefined
  if (!item) return null
  return (
    <div className="rounded-card border border-line bg-surface px-2.5 py-2 text-xs text-ink shadow-pop">
      <p className="font-semibold">{statusLabel(item.status)}</p>
      <p className="mt-0.5 text-ink-muted">
        <span className="font-mono tabular-nums text-ink">{formatNumber(item.count)}</span>{' '}
        · {percent(item.count, total, formatNumber)}
      </p>
    </div>
  )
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
  const slices = useMemo(() => data.filter((item) => item.count > 0), [data])

  return (
    <figure className="m-0" aria-label={ariaLabel}>
      {total === 0 ? (
        <p className="py-10 text-center text-sm text-ink-muted">{emptyLabel}</p>
      ) : (
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center lg:flex-col xl:flex-row">
          <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
            <PieChart width={SIZE} height={SIZE} accessibilityLayer>
              <Pie
                data={slices}
                dataKey="count"
                nameKey="status"
                innerRadius={58}
                outerRadius={80}
                paddingAngle={2}
                cornerRadius={3}
                stroke="none"
                isAnimationActive={false}
              >
                {slices.map((item) => (
                  <Cell key={item.status} fill={statusColors[item.status]} />
                ))}
              </Pie>
              <Tooltip
                content={(props) => (
                  <StatusTooltip
                    active={Boolean(props.active)}
                    payload={props.payload as unknown as Array<{ payload?: DashboardStatusCount }> | undefined}
                    total={total}
                    statusLabel={statusLabel}
                    formatNumber={formatNumber}
                  />
                )}
              />
            </PieChart>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-mono text-2xl font-semibold tabular-nums text-ink">
                {formatNumber(total)}
              </span>
              <span className="text-xs text-ink-muted">{totalLabel}</span>
            </div>
          </div>

          <ul className="w-full min-w-0 flex-1 space-y-2.5">
            {data.map((item) => (
              <li key={item.status} className="flex items-center gap-2.5 text-sm">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: statusColors[item.status] }}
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
            ))}
          </ul>
        </div>
      )}
    </figure>
  )
}
