import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Loader2, Package, Search, ShoppingCart, Users } from 'lucide-react'
import { api } from '../../lib/api.js'
import type { OrderLine } from '../../api/types.js'
import { cn } from '../../lib/cn.js'
import { Dialog, DialogContent } from '../primitives/index.js'
import { formatCurrency } from '../../lib/format.js'
import { OrderLinesSummary } from '../orders/OrderLines.js'

interface ResultRow {
  id: string
  label: string
  sub?: string
  items?: OrderLine[]
  price?: number
  currency?: string
}

interface SearchGroup {
  key: 'orders' | 'customers' | 'products'
  icon: typeof ShoppingCart
  rows: ResultRow[]
}

function useDebouncedValue<T>(value: T, delay = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(id)
  }, [value, delay])
  return debounced
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t, i18n } = useTranslation('layout')
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const debounced = useDebouncedValue(query.trim())
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActiveIndex(0)
    }
  }, [open])

  const { data: groups = [], isFetching } = useQuery<SearchGroup[]>({
    queryKey: ['global-search', debounced],
    enabled: open && debounced.length >= 2,
    queryFn: async () => {
      const term = encodeURIComponent(debounced)
      const [orders, customers, products] = await Promise.all([
        api.get<{ data: Array<{ id: string; customerName?: string; customer?: { name?: string | null; phone?: string }; items?: OrderLine[]; platformOrderId?: string }> }>(`/orders?search=${term}&limit=5`).catch(() => ({ data: [] })),
        api.get<{ data: Array<{ id: string; name?: string | null; phone?: string }> }>(`/customers?search=${term}&limit=5`).catch(() => ({ data: [] })),
        api.get<{ data: Array<{ id: string; name?: string; price?: number; currency?: string }> }>(`/products?search=${term}&limit=5`).catch(() => ({ data: [] })),
      ])
      return [
        {
          key: 'orders' as const,
          icon: ShoppingCart,
          rows: (orders.data ?? []).map((order) => ({
            id: order.id,
            label: order.customerName || order.customer?.name || order.platformOrderId || order.id,
            items: order.items ?? [],
          })),
        },
        {
          key: 'customers' as const,
          icon: Users,
          rows: (customers.data ?? []).map((customer) => ({
            id: customer.id,
            label: customer.name || customer.phone || customer.id,
            sub: customer.phone,
          })),
        },
        {
          key: 'products' as const,
          icon: Package,
          rows: (products.data ?? []).map((product) => ({
            id: product.id,
            label: product.name || product.id,
            price: product.price,
            currency: product.currency,
          })),
        },
      ].filter((group) => group.rows.length > 0) as SearchGroup[]
    },
  })

  const flatRows = groups.flatMap((group) => group.rows.map((row) => ({ group: group.key, row })))

  const go = (group: SearchGroup['key'], row: ResultRow) => {
    onOpenChange(false)
    const term = encodeURIComponent(debounced)
    if (group === 'orders') navigate(`/dashboard/orders?search=${term}`)
    if (group === 'customers') navigate(`/dashboard/customers?search=${term}`)
    if (group === 'products') navigate(`/dashboard/catalog?search=${term}`)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('search.title')} description={t('search.hint')} className="max-w-xl">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActiveIndex((index) => Math.min(index + 1, Math.max(flatRows.length - 1, 0)))
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActiveIndex((index) => Math.max(index - 1, 0))
              }
              if (event.key === 'Enter' && flatRows[activeIndex]) {
                event.preventDefault()
                go(flatRows[activeIndex].group, flatRows[activeIndex].row)
              }
            }}
            placeholder={t('search.placeholder')}
            aria-label={t('search.title')}
            className="h-11 w-full rounded-input border border-line-strong bg-surface ps-9 pe-3 text-sm text-ink placeholder:text-ink-faint focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25"
          />
          {isFetching && <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-ink-faint" aria-hidden />}
        </div>

        {debounced.length < 2 ? (
          <p className="py-6 text-center text-[13px] text-ink-muted">{t('search.placeholder')}</p>
        ) : groups.length === 0 && !isFetching ? (
          <p className="py-6 text-center text-[13px] text-ink-muted">{t('search.empty')}</p>
        ) : (
          <div className="max-h-80 space-y-4 overflow-y-auto">
            {groups.map((group) => {
              const Icon = group.icon
              return (
                <div key={group.key}>
                  <p className="mb-1 px-2 text-xs font-medium text-ink-faint">{t(`search.${group.key}`)}</p>
                  <div className="flex flex-col gap-0.5">
                    {group.rows.map((row) => {
                      const index = flatRows.findIndex(
                        (flat) => flat.group === group.key && flat.row.id === row.id,
                      )
                      return (
                        <button
                          key={`${group.key}-${row.id}`}
                          type="button"
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => go(group.key, row)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-btn px-2 py-2 text-start text-sm transition-colors',
                            index === activeIndex ? 'bg-surface-sunken' : 'hover:bg-surface-sunken',
                          )}
                        >
                          <Icon className="size-4 shrink-0 text-ink-muted" aria-hidden />
                          <span className="min-w-0 flex-1 truncate text-ink">{row.label}</span>
                          {row.items ? (
                            <OrderLinesSummary
                              items={row.items}
                              language={i18n.language}
                              className="max-w-[45%] shrink-0 text-xs text-ink-faint"
                            />
                          ) : (row.price !== undefined || row.sub) && (
                            <span className="truncate text-xs text-ink-faint">
                              {row.price !== undefined ? formatCurrency(row.price, i18n.language, row.currency) : row.sub}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function useCommandPalette() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  return { open, setOpen }
}
