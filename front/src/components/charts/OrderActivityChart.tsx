import { useMemo } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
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

interface SeriesPoint extends DashboardOrderTrendPoint {
  pending: number
}

const TICK_COUNT = 4
const AXIS_COLOR = 'rgb(var(--ink-faint))'
const GRID_COLOR = 'rgb(var(--line))'
const CURSOR_COLOR = 'rgb(var(--line-strong))'
const RECEIVED_COLOR = 'rgb(var(--chart-received))'
const CONFIRMED_COLOR = 'rgb(var(--chart-confirmed))'
const PENDING_COLOR = 'rgb(var(--chart-pending))'
const CANCELLED_COLOR = 'rgb(var(--chart-cancelled))'

function niceScale(maxValue: number) {
  const max = Math.max(1, maxValue)
  const step = max <= TICK_COUNT ? 1 : Math.ceil(max / TICK_COUNT)
  return { step, max: step * TICK_COUNT }
}

function ActivityTooltip({
  active,
  payload,
  tooltip,
  formatDate,
  formatNumber,
}: {
  active?: boolean
  payload?: Array<{ payload?: SeriesPoint }>
  tooltip: OrderActivityChartProps['tooltip']
  formatDate: (date: string) => string
  formatNumber: (value: number) => string
}) {
  const point = active ? payload?.[0]?.payload : undefined
  if (!point) return null
  const rows = [
    { label: tooltip.created, value: point.created, color: undefined },
    { label: tooltip.confirmed, value: point.confirmed, color: CONFIRMED_COLOR },
    { label: tooltip.pending, value: point.pending, color: PENDING_COLOR },
    { label: tooltip.cancelled, value: point.cancelled, color: CANCELLED_COLOR },
  ]
  return (
    <div className="min-w-36 rounded-card border border-line bg-surface p-2.5 text-xs text-ink shadow-pop">
      <p className="mb-1.5 text-xs font-semibold text-ink">{formatDate(point.date)}</p>
      <dl className="space-y-0.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-1.5 text-ink-muted">
              {row.color && (
                <span className="size-2 rounded-full" style={{ backgroundColor: row.color }} aria-hidden />
              )}
              {row.label}
            </dt>
            <dd className="font-mono font-semibold tabular-nums">{formatNumber(row.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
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
  const series = useMemo<SeriesPoint[]>(
    () =>
      data.map((point) => ({
        ...point,
        pending: Math.max(0, point.created - point.confirmed - point.cancelled),
      })),
    [data],
  )

  const maxCreated = Math.max(0, ...series.map((point) => point.created))
  const { step, max: yMax } = niceScale(maxCreated)
  const ticks = Array.from({ length: TICK_COUNT + 1 }, (_, index) => index * step)
  const isEmpty = series.length === 0 || maxCreated === 0

  return (
    <figure className="m-0 flex h-full min-h-0 flex-1 flex-col" aria-label={ariaLabel}>
      <div className="relative min-h-[232px] w-full min-w-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={series}
            margin={{ top: 10, right: 8, left: -10, bottom: 0 }}
            accessibilityLayer
          >
            <CartesianGrid strokeDasharray="3 5" vertical={false} stroke={GRID_COLOR} />
            <XAxis
              dataKey="date"
              tickFormatter={(value) => formatDate(String(value))}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
              minTickGap={26}
              tickMargin={10}
              tick={{ fill: AXIS_COLOR, fontSize: 12, fontFamily: 'IBM Plex Mono, monospace' }}
            />
            <YAxis
              allowDecimals={false}
              domain={[0, yMax]}
              ticks={ticks}
              tickLine={false}
              axisLine={false}
              width={36}
              tick={{ fill: AXIS_COLOR, fontSize: 12, fontFamily: 'IBM Plex Mono, monospace' }}
            />
            <Tooltip
              cursor={{ stroke: CURSOR_COLOR, strokeDasharray: '3 4', strokeWidth: 1 }}
              content={(props) => (
                <ActivityTooltip
                  active={Boolean(props.active)}
                  payload={props.payload as unknown as Array<{ payload?: SeriesPoint }> | undefined}
                  tooltip={tooltip}
                  formatDate={formatDate}
                  formatNumber={formatNumber}
                />
              )}
            />
            <Area
              type="monotone"
              dataKey="created"
              name={tooltip.created}
              stroke={RECEIVED_COLOR}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill={RECEIVED_COLOR}
              fillOpacity={0.06}
              dot={{ r: 2, strokeWidth: 0, fill: RECEIVED_COLOR }}
              activeDot={{ r: 4, strokeWidth: 0, fill: RECEIVED_COLOR }}
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="confirmed"
              name={tooltip.confirmed}
              stroke={CONFIRMED_COLOR}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill={CONFIRMED_COLOR}
              fillOpacity={0.12}
              dot={{ r: 2.4, strokeWidth: 0, fill: CONFIRMED_COLOR }}
              activeDot={{ r: 4.5, strokeWidth: 0, fill: CONFIRMED_COLOR }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
        {isEmpty && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-ink-muted">
            {emptyLabel}
          </p>
        )}
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
        <span className="sr-only">{title}</span>
        <span className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: RECEIVED_COLOR }} aria-hidden />
            {legend.received}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: CONFIRMED_COLOR }} aria-hidden />
            {legend.confirmed}
          </span>
        </span>
      </figcaption>

      <div className="sr-only">
        <table>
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
      </div>
    </figure>
  )
}
