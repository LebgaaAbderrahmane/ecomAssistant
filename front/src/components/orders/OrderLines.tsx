import type { OrderLine } from '../../api/types.js'
import { cn } from '../../lib/cn.js'
import { formatCurrency, formatNumber } from '../../lib/format.js'

export interface OrderLineSummaryItem {
  productName: string
  optionLabel?: string | null
  quantity: number
}

export function formatOrderLineTitle(item: OrderLineSummaryItem): string {
  const option = item.optionLabel?.trim()
  const label = option ? `${item.productName} (${option})` : item.productName
  return `${label} ×${item.quantity}`
}

export function formatOrderLinesTitle(items: readonly OrderLineSummaryItem[]): string {
  return items.map(formatOrderLineTitle).join(', ')
}

export function orderLinesSummaryParts(
  items: readonly OrderLineSummaryItem[],
  language?: string,
): { primary: string; suffix: string | null; title: string } {
  if (items.length === 0) {
    return { primary: '—', suffix: null, title: '' }
  }
  const first = items[0]
  const title = formatOrderLinesTitle(items)
  if (items.length > 1) {
    return {
      primary: first.productName,
      suffix: `+${formatNumber(items.length - 1, language)}`,
      title,
    }
  }
  if (first.quantity > 1) {
    return {
      primary: first.productName,
      suffix: `×${formatNumber(first.quantity, language)}`,
      title,
    }
  }
  return { primary: first.productName, suffix: null, title }
}

export function formatOrderLinesSummary(
  items: readonly OrderLineSummaryItem[],
  language?: string,
): string {
  if (items.length === 0) return ''
  const { primary, suffix } = orderLinesSummaryParts(items, language)
  return suffix ? `${primary} ${suffix}` : primary
}

export function orderProductSortKey(items: readonly OrderLineSummaryItem[]): string {
  return items.map((item) => item.productName).join(', ')
}

export function OrderLinesSummary({
  items,
  language,
  className,
  suffixClassName,
}: {
  items: readonly OrderLineSummaryItem[]
  language?: string
  className?: string
  suffixClassName?: string
}) {
  const { primary, suffix, title } = orderLinesSummaryParts(items, language)

  return (
    <span
      className={cn('flex min-w-0 items-baseline gap-1.5', className)}
      title={title || undefined}
    >
      <span className="min-w-0 truncate">{primary}</span>
      {suffix && (
        <span
          dir="ltr"
          className={cn(
            'shrink-0 font-mono text-xs tabular-nums text-ink-faint',
            suffixClassName,
          )}
        >
          {suffix}
        </span>
      )}
    </span>
  )
}

export function OrderLinesList({
  items,
  currency,
  language,
  compact = false,
}: {
  items: readonly OrderLine[]
  currency?: string
  language?: string
  compact?: boolean
}) {
  if (items.length === 0) {
    return <p className="py-2 text-xs text-ink-muted">—</p>
  }

  return (
    <ul className="divide-y divide-line-light">
      {items.map((item) => {
        const option = item.optionLabel.trim()
        return (
          <li
            key={item.id}
            className={cn(
              'flex items-start justify-between gap-3',
              compact ? 'py-2 text-xs' : 'py-2.5 text-sm',
            )}
          >
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium text-ink">{item.productName}</p>
              {option && (
                <p className="mt-0.5 break-words text-xs text-ink-muted">{option}</p>
              )}
            </div>
            <div className="shrink-0 text-end">
              <p className="font-mono font-medium tabular-nums text-ink">
                {formatCurrency(item.unitPrice, language, currency)}
              </p>
              <p dir="ltr" className="mt-0.5 font-mono text-xs tabular-nums text-ink-muted">
                ×{formatNumber(item.quantity, language)}
              </p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
