import { useCallback, useEffect, useMemo, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  AlignJustify,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Hash,
  MessageCircle,
  MoreHorizontal,
  Package,
  Pause,
  Play,
  RefreshCw,
  Rows3,
  Search,
  Truck,
  X,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { Page } from '../../components/layout/Page.js'
import { OrderDrawer } from '../../components/orders/OrderDrawer.js'
import { ProviderShipModal } from '../../components/ui/ProviderShipModal.js'
import { TrackingModal } from '../../components/ui/TrackingModal.js'
import {
  Badge,
  Banner,
  Button,
  buttonVariants,
  Checkbox,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
} from '../../components/primitives/index.js'
import {
  useBulkOrderHold,
  useBulkOrderStatus,
  useBulkOrderTracking,
  useOrders,
  useOrdersIds,
} from '../../api/queries.js'
import type { Order, OrderStatus } from '../../api/types.js'
import { cn } from '../../lib/cn.js'
import {
  formatCurrency,
  formatDateTime,
  formatPhone,
  formatRelativeTime,
} from '../../lib/format.js'

const ORDER_VIEWS = [
  'all',
  'needs_action',
  'pending',
  'confirmed',
  'shipped',
  'delivered',
  'failed',
  'no_answer',
] as const

type OrderView = (typeof ORDER_VIEWS)[number]

const VIEW_PARAMS: Record<OrderView, { status?: string; noAnswer?: boolean }> = {
  all: {},
  needs_action: { status: 'PENDING,PROCESSING' },
  pending: { status: 'PENDING' },
  confirmed: { status: 'CONFIRMED' },
  shipped: { status: 'SHIPPED' },
  delivered: { status: 'DELIVERED' },
  failed: { status: 'CANCELLED' },
  no_answer: { noAnswer: true },
}

const STATUS_OPTIONS: OrderStatus[] = [
  'PENDING',
  'CONFIRMED',
  'PROCESSING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
]

const COLUMN_ORDER = [
  'orderId',
  'customer',
  'phone',
  'product',
  'wilaya',
  'total',
  'status',
  'agent',
  'age',
] as const

type ColumnKey = (typeof COLUMN_ORDER)[number]

const COLUMN_WIDTH: Record<ColumnKey, string> = {
  orderId: 'w-[8%]',
  customer: 'w-[11%]',
  phone: 'w-[12%]',
  product: 'w-[15%]',
  wilaya: 'w-[9%]',
  total: 'w-[8%]',
  status: 'w-[10%]',
  agent: 'w-[8%]',
  age: 'w-[7%]',
}

type SortKey =
  | 'platformOrderId'
  | 'customerName'
  | 'customerPhone'
  | 'productName'
  | 'wilaya'
  | 'totalAmount'
  | 'status'
  | 'agent'
  | 'createdAt'

type SortDirection = 'asc' | 'desc'

const COLUMN_SORT: Record<ColumnKey, SortKey> = {
  orderId: 'platformOrderId',
  customer: 'customerName',
  phone: 'customerPhone',
  product: 'productName',
  wilaya: 'wilaya',
  total: 'totalAmount',
  status: 'status',
  agent: 'agent',
  age: 'createdAt',
}

const SORT_KEYS: SortKey[] = [
  'platformOrderId',
  'customerName',
  'customerPhone',
  'productName',
  'wilaya',
  'totalAmount',
  'status',
  'agent',
  'createdAt',
]

function parseViewParam(raw: string | null): OrderView | null {
  if (raw && (ORDER_VIEWS as readonly string[]).includes(raw)) return raw as OrderView
  return null
}

function parseStatuses(raw: string | null): OrderStatus[] {
  if (!raw) return []
  return raw
    .split(',')
    .filter((status): status is OrderStatus =>
      (STATUS_OPTIONS as string[]).includes(status),
    )
}

function deriveView(searchParams: URLSearchParams): OrderView {
  const explicit = parseViewParam(searchParams.get('view'))
  if (explicit) return explicit
  if (searchParams.get('noAnswer') === 'true') return 'no_answer'
  const statuses = parseStatuses(searchParams.get('status'))
  if (statuses.length === 1) {
    switch (statuses[0]) {
      case 'PENDING':
        return 'pending'
      case 'CONFIRMED':
        return 'confirmed'
      case 'SHIPPED':
        return 'shipped'
      case 'DELIVERED':
        return 'delivered'
      case 'CANCELLED':
        return 'failed'
      default:
        break
    }
  }
  if (
    statuses.length === 2 &&
    statuses.includes('PENDING') &&
    statuses.includes('PROCESSING')
  ) {
    return 'needs_action'
  }
  return 'all'
}

function effectiveFilters(searchParams: URLSearchParams): {
  status?: string
  noAnswer: boolean
} {
  const explicit = parseViewParam(searchParams.get('view'))
  if (explicit) {
    const preset = VIEW_PARAMS[explicit]
    return { status: preset.status, noAnswer: preset.noAnswer ?? false }
  }
  const statuses = parseStatuses(searchParams.get('status'))
  return {
    status: statuses.length > 0 ? statuses.join(',') : undefined,
    noAnswer: searchParams.get('noAnswer') === 'true',
  }
}

function parseCursorStack(raw: string | null): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((cursor) => cursor.trim())
    .filter(Boolean)
}

function parseColumns(raw: string | null): Set<ColumnKey> {
  if (!raw) return new Set(COLUMN_ORDER)
  const parsed = raw
    .split(',')
    .filter((column): column is ColumnKey =>
      (COLUMN_ORDER as readonly string[]).includes(column),
    )
  if (parsed.length === 0) return new Set(COLUMN_ORDER)
  const columns = new Set(parsed)
  columns.add('orderId')
  return columns
}

function parseSort(raw: string | null, rawDir: string | null): {
  sort: SortKey
  dir: SortDirection
} {
  const sort = raw && (SORT_KEYS as string[]).includes(raw) ? (raw as SortKey) : 'createdAt'
  return { sort, dir: rawDir === 'asc' ? 'asc' : 'desc' }
}

function formatWhatsAppUrl(phone: string): string {
  const clean = phone.replace(/[^0-9]/g, '')
  return `https://wa.me/${clean}`
}

function OrdersSkeleton() {
  return (
    <div className="rounded-card border border-line bg-surface p-3 sm:p-4">
      <div className="hidden space-y-3 xl:block">
        <div className="grid grid-cols-10 gap-3">
          {Array.from({ length: 10 }).map((_, index) => (
            <Skeleton key={index} className="h-4 w-full" />
          ))}
        </div>
        {Array.from({ length: 7 }).map((_, row) => (
          <div key={row} className="grid grid-cols-10 gap-3">
            {Array.from({ length: 10 }).map((_, cell) => (
              <Skeleton key={cell} className="h-4 w-full" />
            ))}
          </div>
        ))}
      </div>
      <div className="space-y-3 xl:hidden">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="space-y-2 rounded-card border border-line p-3">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-16" />
            </div>
            <Skeleton className="h-4 w-40" />
            <div className="grid grid-cols-2 gap-2">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Orders() {
  const { t, i18n } = useTranslation('orders')
  const [searchParams, setSearchParams] = useSearchParams()

  const search = searchParams.get('search') ?? ''
  const activeView = deriveView(searchParams)
  const filters = effectiveFilters(searchParams)
  const dateRangeParam = searchParams.get('dateRange')
  const dateRange =
    dateRangeParam && ['today', 'week', 'month', 'year'].includes(dateRangeParam)
      ? dateRangeParam
      : null
  const orderParam = searchParams.get('order')
  const cursorStack = useMemo(() => parseCursorStack(searchParams.get('cursor')), [searchParams])
  const currentCursor = cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined
  const { sort, dir } = parseSort(searchParams.get('sort'), searchParams.get('dir'))
  const density = searchParams.get('density') === 'compact' ? 'compact' : 'comfortable'
  const visibleColumns = useMemo(() => parseColumns(searchParams.get('columns')), [searchParams])
  const selectedStatuses = useMemo(
    () => parseStatuses(searchParams.get('status')),
    [searchParams],
  )

  const [searchInput, setSearchInput] = useState(search)
  const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set())
  const [selectAllRequested, setSelectAllRequested] = useState(false)
  const [confirmAction, setConfirmAction] = useState<
    | { kind: 'status'; status: 'CONFIRMED' | 'CANCELLED'; ids: string[]; singleLabel?: string }
    | { kind: 'hold'; hold: boolean; ids: string[]; singleLabel?: string }
    | null
  >(null)
  const [trackingTarget, setTrackingTarget] = useState<{
    ids: string[]
    source: 'bulk' | 'single'
  } | null>(null)
  const [shipTarget, setShipTarget] = useState<{
    ids: string[]
    source: 'bulk' | 'single'
  } | null>(null)

  const mutateParams = useCallback(
    (
      mutate: (next: URLSearchParams) => void,
      options?: { replace?: boolean; resetCursor?: boolean },
    ) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          mutate(next)
          if (options?.resetCursor) next.delete('cursor')
          return next
        },
        { replace: options?.replace },
      )
    },
    [setSearchParams],
  )

  useEffect(() => {
    setSearchInput(search)
  }, [search])

  useEffect(() => {
    if (searchInput === search) return
    const timer = window.setTimeout(() => {
      mutateParams(
        (next) => {
          const trimmed = searchInput.trim()
          if (trimmed) next.set('search', trimmed)
          else next.delete('search')
        },
        { replace: true, resetCursor: true },
      )
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, search, mutateParams])

  const queryParams = useMemo(
    () => ({
      status: filters.status,
      search: search.trim() || undefined,
      dateRange: dateRange || undefined,
      noAnswer: filters.noAnswer ? true : undefined,
      cursor: currentCursor,
      limit: 20,
    }),
    [filters.status, filters.noAnswer, search, dateRange, currentCursor],
  )
  const ordersQuery = useOrders(queryParams)
  const orders = useMemo(() => ordersQuery.data?.data ?? [], [ordersQuery.data])
  const total = ordersQuery.data?.pagination.total ?? 0
  const pagination = ordersQuery.data?.pagination

  const idsParams = useMemo(
    () => ({
      status: filters.status,
      search: search.trim() || undefined,
      dateRange: dateRange || undefined,
      noAnswer: filters.noAnswer ? true : undefined,
    }),
    [filters.status, filters.noAnswer, search, dateRange],
  )
  const idsQuery = useOrdersIds(idsParams, selectAllRequested)

  useEffect(() => {
    if (!selectAllRequested) return
    if (idsQuery.isSuccess && idsQuery.data) {
      setSelectedOrders(new Set(idsQuery.data.ids))
      setSelectAllRequested(false)
    } else if (idsQuery.isError) {
      setSelectAllRequested(false)
      toast.error(t('toast.selectAllError'))
    }
  }, [selectAllRequested, idsQuery.isSuccess, idsQuery.isError, idsQuery.data, t])

  const filterKey = useMemo(
    () =>
      JSON.stringify({
        status: filters.status ?? '',
        search: search.trim(),
        dateRange: dateRange ?? '',
        noAnswer: filters.noAnswer,
        cursor: currentCursor ?? '',
      }),
    [filters.status, filters.noAnswer, search, dateRange, currentCursor],
  )

  useEffect(() => {
    setSelectedOrders(new Set())
    setSelectAllRequested(false)
  }, [filterKey])

  useEffect(() => {
    const handler = () => {
      toast.success(t('toast.newOrder'))
    }
    window.addEventListener('order:created', handler)
    return () => window.removeEventListener('order:created', handler)
  }, [t])

  const bulkStatus = useBulkOrderStatus()
  const bulkHold = useBulkOrderHold()
  const bulkTracking = useBulkOrderTracking()
  const actionPending = bulkStatus.isPending || bulkHold.isPending || bulkTracking.isPending

  const sortedOrders = useMemo(() => {
    const collator = new Intl.Collator(i18n.language || 'fr', {
      numeric: true,
      sensitivity: 'base',
    })
    const factor = dir === 'asc' ? 1 : -1
    return [...orders].sort((a, b) => {
      let primary = 0
      switch (sort) {
        case 'totalAmount':
          primary = a.totalAmount - b.totalAmount
          break
        case 'createdAt':
          primary = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          break
        case 'platformOrderId':
          primary = collator.compare(a.platformOrderId, b.platformOrderId)
          break
        case 'customerName':
          primary = collator.compare(a.customerName, b.customerName)
          break
        case 'customerPhone':
          primary = collator.compare(a.customerPhone, b.customerPhone)
          break
        case 'productName':
          primary = collator.compare(a.productName, b.productName)
          break
        case 'wilaya':
          primary = collator.compare(a.wilaya, b.wilaya)
          break
        case 'status':
          primary = collator.compare(a.status, b.status)
          break
        case 'agent':
          primary =
            Number(a.conversation?.takenOverByHuman ?? false) -
            Number(b.conversation?.takenOverByHuman ?? false)
          break
      }
      if (primary !== 0) return primary * factor
      return collator.compare(a.id, b.id) * factor
    })
  }, [orders, sort, dir, i18n.language])

  const orderLabelById = useMemo(() => {
    const labels: Record<string, string> = {}
    for (const order of orders) labels[order.id] = order.platformOrderId || order.id
    return labels
  }, [orders])

  const labelFor = useCallback(
    (id: string) => orderLabelById[id] ?? id,
    [orderLabelById],
  )

  const selectedIds = useMemo(() => Array.from(selectedOrders), [selectedOrders])
  const allSelected = total > 0 && selectedOrders.size >= total
  const selectedCount = selectedOrders.size
  const singleSelectedOrder =
    selectedCount === 1 ? orders.find((order) => selectedOrders.has(order.id)) ?? null : null

  const toggleSelect = (id: string) => {
    setSelectedOrders((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSelectAll = (checked: boolean) => {
    if (!checked) {
      setSelectedOrders(new Set())
      return
    }
    if (total > 0 && orders.length >= total) {
      setSelectedOrders(new Set(orders.map((order) => order.id)))
      return
    }
    setSelectAllRequested(true)
  }

  const openOrder = (id: string) => {
    mutateParams((next) => next.set('order', id))
  }

  const closeOrder = () => {
    mutateParams((next) => next.delete('order'), { replace: true })
  }

  const handleRowActivate = (event: ReactMouseEvent<HTMLElement>, id: string) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('a, button, input, [role="checkbox"], [role="menuitem"]')) return
    openOrder(id)
  }

  const applyView = (view: string) => {
    const nextView = view as OrderView
    mutateParams(
      (next) => {
        next.delete('view')
        next.delete('status')
        next.delete('noAnswer')
        if (nextView !== 'all') next.set('view', nextView)
        const preset = VIEW_PARAMS[nextView]
        if (preset.status) next.set('status', preset.status)
        if (preset.noAnswer) next.set('noAnswer', 'true')
      },
      { resetCursor: true },
    )
  }

  const toggleStatus = (status: OrderStatus, checked: boolean) => {
    mutateParams(
      (next) => {
        next.delete('view')
        next.delete('noAnswer')
        const current = parseStatuses(next.get('status'))
        const updated = checked
          ? Array.from(new Set([...current, status]))
          : current.filter((item) => item !== status)
        if (updated.length > 0) next.set('status', updated.join(','))
        else next.delete('status')
      },
      { resetCursor: true },
    )
  }

  const clearFilters = () => {
    mutateParams(
      (next) => {
        next.delete('view')
        next.delete('status')
        next.delete('noAnswer')
        next.delete('search')
        next.delete('dateRange')
      },
      { resetCursor: true },
    )
    setSearchInput('')
  }

  const changeDateRange = (value: string) => {
    mutateParams(
      (next) => {
        if (value === 'all') next.delete('dateRange')
        else next.set('dateRange', value)
      },
      { resetCursor: true },
    )
  }

  const toggleSort = (column: ColumnKey) => {
    const sortKey = COLUMN_SORT[column]
    mutateParams((next) => {
      if (sort === sortKey) {
        next.set('sort', sortKey)
        next.set('dir', dir === 'asc' ? 'desc' : 'asc')
      } else {
        next.set('sort', sortKey)
        next.set('dir', sortKey === 'createdAt' ? 'desc' : 'asc')
      }
    })
  }

  const toggleDensity = () => {
    mutateParams(
      (next) => {
        if (density === 'compact') next.delete('density')
        else next.set('density', 'compact')
      },
      { replace: true },
    )
  }

  const toggleColumn = (column: ColumnKey, checked: boolean) => {
    mutateParams(
      (next) => {
        const current = parseColumns(next.get('columns'))
        const updated = new Set(current)
        if (checked) updated.add(column)
        else updated.delete(column)
        updated.add('orderId')
        if (updated.size === COLUMN_ORDER.length) next.delete('columns')
        else next.set('columns', COLUMN_ORDER.filter((item) => updated.has(item)).join(','))
      },
      { replace: true },
    )
  }

  const goNextPage = () => {
    if (!pagination?.nextCursor) return
    const nextCursor = pagination.nextCursor
    mutateParams((next) => {
      const stack = parseCursorStack(next.get('cursor'))
      stack.push(nextCursor)
      next.set('cursor', stack.join(','))
    })
  }

  const goPrevPage = () => {
    mutateParams((next) => {
      const stack = parseCursorStack(next.get('cursor'))
      stack.pop()
      if (stack.length > 0) next.set('cursor', stack.join(','))
      else next.delete('cursor')
    })
  }

  const errorDetail = (error: unknown) =>
    error instanceof Error ? error.message : undefined

  const runStatus = async (
    status: 'CONFIRMED' | 'CANCELLED',
    ids: string[],
    singleLabel?: string,
  ) => {
    try {
      const result = await bulkStatus.mutateAsync({ orderIds: ids, status })
      const failedCount = Math.max(0, ids.length - result.count)
      if (failedCount > 0) {
        if (ids.length === 1) {
          toast.error(
            t('toast.orderActionFailed', { order: singleLabel ?? labelFor(ids[0]) }),
          )
        } else {
          toast.error(
            t('toast.partialResult', { succeeded: result.count, failed: failedCount }),
            { description: t('toast.retryHint') },
          )
        }
        return false
      }
      if (ids.length === 1 && singleLabel) {
        toast.success(
          t('toast.orderStatusSuccess', {
            order: singleLabel,
            status: t(`status.${status}`),
          }),
        )
      } else {
        toast.success(t('toast.bulkStatusSuccess', { count: result.count }))
      }
      if (ids.every((id) => selectedOrders.has(id))) setSelectedOrders(new Set())
      return true
    } catch (error) {
      if (ids.length === 1) {
        toast.error(
          t('toast.orderActionFailed', { order: singleLabel ?? labelFor(ids[0]) }),
          { description: errorDetail(error) },
        )
      } else {
        toast.error(t('toast.bulkActionFailed', { count: ids.length }), {
          description: errorDetail(error),
        })
      }
      return false
    }
  }

  const runHold = async (hold: boolean, ids: string[], singleLabel?: string) => {
    try {
      await bulkHold.mutateAsync({ orderIds: ids, hold })
      const state = hold ? t('confirm.statePaused') : t('confirm.stateResumed')
      if (ids.length === 1 && singleLabel) {
        toast.success(t('toast.orderHoldSuccess', { order: singleLabel, state }))
      } else {
        toast.success(t('toast.bulkHoldSuccess', { count: ids.length }))
      }
      if (ids.every((id) => selectedOrders.has(id))) setSelectedOrders(new Set())
      return true
    } catch (error) {
      if (ids.length === 1) {
        toast.error(
          t('toast.orderActionFailed', { order: singleLabel ?? labelFor(ids[0]) }),
          { description: errorDetail(error) },
        )
      } else {
        toast.error(t('toast.bulkActionFailed', { count: ids.length }), {
          description: errorDetail(error),
        })
      }
      return false
    }
  }

  const handleTrackingConfirm = async (trackingNumber: string, deliveryProvider: string) => {
    if (!trackingTarget) return
    const ids = trackingTarget.ids
    try {
      const result = await bulkTracking.mutateAsync({
        orderIds: ids,
        trackingNumber,
        deliveryProvider,
      })
      const failedCount = Math.max(0, ids.length - result.count)
      if (failedCount > 0) {
        if (ids.length === 1) {
          toast.error(t('toast.orderActionFailed', { order: labelFor(ids[0]) }))
        } else {
          toast.error(
            t('toast.partialResult', { succeeded: result.count, failed: failedCount }),
            { description: t('toast.retryHint') },
          )
        }
        return
      }
      if (ids.length === 1) {
        toast.success(t('toast.orderTrackedSuccess', { order: labelFor(ids[0]) }))
      } else {
        toast.success(t('toast.trackingSuccess', { count: result.count }))
      }
      if (
        trackingTarget.source === 'bulk' ||
        ids.every((id) => selectedOrders.has(id))
      ) {
        setSelectedOrders(new Set())
      }
      setTrackingTarget(null)
    } catch (error) {
      if (ids.length === 1) {
        toast.error(t('toast.orderActionFailed', { order: labelFor(ids[0]) }), {
          description: errorDetail(error),
        })
      } else {
        toast.error(t('toast.bulkActionFailed', { count: ids.length }), {
          description: errorDetail(error),
        })
      }
    }
  }

  const handleConfirmAction = async () => {
    if (!confirmAction) return
    const action = confirmAction
    if (action.kind === 'status') {
      await runStatus(action.status, action.ids, action.singleLabel)
    } else {
      await runHold(action.hold, action.ids, action.singleLabel)
    }
    setConfirmAction(null)
  }

  const hasActiveFilters = Boolean(
    filters.status ||
      filters.noAnswer ||
      search.trim() ||
      dateRange ||
      activeView !== 'all',
  )

  const isNoAnswerOrder = (order: Order) =>
    Boolean(order.noAnswerAt) && order.status === 'PENDING'

  const renderStatusBadges = (order: Order) => (
    <div className="flex flex-wrap items-center gap-1">
      <StatusBadge
        status={order.status.toLowerCase()}
        label={t(`status.${order.status}`, { defaultValue: order.status })}
      />
      {isNoAnswerOrder(order) && <Badge variant="warning">{t('table.noAnswer')}</Badge>}
    </div>
  )

  const renderAgentBadge = (order: Order, short = false) => {
    const paused = order.conversation?.takenOverByHuman ?? false
    const label = short
      ? paused
        ? t('agent.pausedShort')
        : t('agent.activeShort')
      : paused
        ? t('agent.paused')
        : t('agent.active')
    return <StatusBadge status={paused ? 'paused' : 'active'} label={label} />
  }

  const rowPadding = density === 'compact' ? 'py-1.5' : 'py-2.5'
  const cellClass = cn('px-2 align-middle text-[13px]', rowPadding)

  const renderTableCell = (order: Order, column: ColumnKey) => {
    switch (column) {
      case 'orderId':
        return (
          <TableCell key={column} className={cn(cellClass, 'font-mono text-xs')}>
            <button
              type="button"
              dir="ltr"
              onClick={() => openOrder(order.id)}
              aria-label={t('actions.openOrder', { order: order.platformOrderId || order.id })}
              className="block max-w-full truncate text-start font-mono text-xs font-medium tabular text-brand-700 hover:underline dark:text-brand-300"
            >
              #{order.platformOrderId}
            </button>
          </TableCell>
        )
      case 'customer':
        return (
          <TableCell key={column} className={cn(cellClass, 'truncate')}>
            <span className="block truncate" title={order.customerName}>
              {order.customerName}
            </span>
          </TableCell>
        )
      case 'phone':
        return (
          <TableCell key={column} className={cn(cellClass, 'truncate')}>
            <span
              dir="ltr"
              title={order.customerPhone}
              className="block truncate font-mono text-xs tabular"
            >
              {formatPhone(order.customerPhone)}
            </span>
          </TableCell>
        )
      case 'product':
        return (
          <TableCell key={column} className={cn(cellClass, 'truncate')}>
            <span className="block truncate" title={`${order.productName} ×${order.quantity}`}>
              {order.productName}{' '}
              <span className="tabular text-ink-faint">×{order.quantity}</span>
            </span>
          </TableCell>
        )
      case 'wilaya':
        return (
          <TableCell key={column} className={cn(cellClass, 'truncate')}>
            <span
              className="block truncate"
              title={order.commune ? `${order.wilaya}, ${order.commune}` : order.wilaya}
            >
              {order.wilaya}
              {order.commune ? `, ${order.commune}` : ''}
            </span>
          </TableCell>
        )
      case 'total':
        return (
          <TableCell key={column} className={cn(cellClass, 'text-end font-medium tabular')}>
            {formatCurrency(order.totalAmount, i18n.language)}
          </TableCell>
        )
      case 'status':
        return (
          <TableCell key={column} className={cn(cellClass, 'whitespace-normal')}>
            {renderStatusBadges(order)}
          </TableCell>
        )
      case 'agent':
        return (
          <TableCell key={column} className={cn(cellClass, 'whitespace-normal')}>
            {renderAgentBadge(order, true)}
          </TableCell>
        )
      case 'age':
        return (
          <TableCell key={column} className={cn(cellClass, 'text-xs text-ink-muted')}>
            <time
              dateTime={order.createdAt}
              title={formatDateTime(order.createdAt, i18n.language)}
            >
              {formatRelativeTime(order.createdAt, i18n.language)}
            </time>
          </TableCell>
        )
    }
  }

  const renderSortableHead = (column: ColumnKey) => {
    if (!visibleColumns.has(column)) return null
    const sortKey = COLUMN_SORT[column]
    const active = sort === sortKey
    const ariaSort = active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'
    const label = t(`columns.${column}`)
    return (
      <TableHead
        key={column}
        aria-sort={ariaSort}
        className={cn('px-2', COLUMN_WIDTH[column])}
      >
        <button
          type="button"
          onClick={() => toggleSort(column)}
          title={t('table.sortBy', { column: label })}
          className="inline-flex max-w-full items-center gap-1 text-start text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
        >
          <span className="truncate">{label}</span>
          {active ? (
            dir === 'asc' ? (
              <ArrowUp className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <ArrowDown className="size-3.5 shrink-0" aria-hidden />
            )
          ) : (
            <ArrowUpDown className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
          )}
        </button>
      </TableHead>
    )
  }

  const renderRowMenu = (order: Order) => {
    const paused = order.conversation?.takenOverByHuman ?? false
    const canConfirm = order.status === 'PENDING' || order.status === 'PROCESSING'
    const canCancel =
      order.status !== 'CANCELLED' &&
      order.status !== 'SHIPPED' &&
      order.status !== 'DELIVERED'
    const canShip = order.status === 'CONFIRMED' && !order.trackingNumber
    const label = order.platformOrderId || order.id

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            aria-label={t('actions.more')}
            title={t('actions.more')}
            size="icon-sm"
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            disabled={actionPending || !canConfirm}
            onSelect={() => void runStatus('CONFIRMED', [order.id], label)}
          >
            <Check className="size-4" aria-hidden />
            {t('actions.confirm')}
          </DropdownMenuItem>
          <DropdownMenuItem
            danger
            disabled={actionPending || !canCancel}
            onSelect={() =>
              setConfirmAction({
                kind: 'status',
                status: 'CANCELLED',
                ids: [order.id],
                singleLabel: label,
              })
            }
          >
            <XCircle className="size-4" aria-hidden />
            {t('actions.cancel')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={actionPending}
            onSelect={() => void runHold(!paused, [order.id], label)}
          >
            {paused ? (
              <Play className="size-4" aria-hidden />
            ) : (
              <Pause className="size-4" aria-hidden />
            )}
            {paused ? t('actions.resumeAgent') : t('actions.pauseAgent')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={actionPending}
            onSelect={() => setTrackingTarget({ ids: [order.id], source: 'single' })}
          >
            <Hash className="size-4" aria-hidden />
            {t('actions.tracking')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={actionPending || !canShip}
            onSelect={() => setShipTarget({ ids: [order.id], source: 'single' })}
          >
            <Truck className="size-4" aria-hidden />
            {t('actions.ship')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const renderWhatsAppLink = (order: Order) => (
    <a
      href={formatWhatsAppUrl(order.customerPhone)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t('actions.whatsapp')}
      title={t('actions.whatsapp')}
      onClick={(event) => event.stopPropagation()}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-btn text-ink-faint transition-colors hover:bg-surface-sunken hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <MessageCircle className="size-4" aria-hidden />
    </a>
  )

  const confirmTitle = !confirmAction
    ? ''
    : confirmAction.kind === 'status'
      ? t('confirm.statusTitle', { count: confirmAction.ids.length })
      : t('confirm.holdTitle', {
          action: confirmAction.hold ? t('confirm.holdPause') : t('confirm.holdResume'),
        })

  const confirmDescription = !confirmAction
    ? ''
    : confirmAction.kind === 'status'
      ? t('confirm.statusDescription', {
          count: confirmAction.ids.length,
          status: t(`status.${confirmAction.status}`),
        })
      : t('confirm.holdDescription', {
          count: confirmAction.ids.length,
          state: confirmAction.hold ? t('confirm.statePaused') : t('confirm.stateResumed'),
        })

  const confirmDestination =
    confirmAction?.kind === 'status' && confirmAction.status === 'CANCELLED'
      ? 'CANCELLED'
      : confirmAction?.kind === 'status'
        ? 'CONFIRMED'
        : 'HOLD'

  const isConfirmPending = bulkStatus.isPending || bulkHold.isPending
  const showSkeleton = ordersQuery.isPending && !ordersQuery.data
  const showError = ordersQuery.isError && !ordersQuery.data
  const isEmpty = !showSkeleton && !showError && sortedOrders.length === 0

  return (
    <Page
      title={t('title')}
      description={t('subtitle', { count: total })}
      actions={
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void ordersQuery.refetch()}
          disabled={ordersQuery.isFetching}
        >
          <RefreshCw
            className={cn('size-4', ordersQuery.isFetching && 'animate-spin')}
            aria-hidden
          />
          {t('actions.refresh')}
        </Button>
      }
    >
      <div className="space-y-3">
        <Tabs value={activeView} onValueChange={applyView}>
          <TabsList className="w-full justify-start sm:w-auto">
            {ORDER_VIEWS.map((view) => (
              <TabsTrigger key={view} value={view}>
                {t(`views.${view}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
          <div className="relative w-full lg:max-w-xs">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
              aria-hidden
            />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t('filters.searchPlaceholder')}
              aria-label={t('filters.searchLabel')}
              className="ps-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="secondary"
                  aria-label={t('filters.status')}
                  className="justify-between font-normal"
                >
                  <span className="truncate">
                    {selectedStatuses.length === 0
                      ? t('filters.allStatuses')
                      : selectedStatuses.length === 1
                        ? t(`status.${selectedStatuses[0]}`)
                        : t('filters.status')}
                  </span>
                  {selectedStatuses.length > 1 && (
                    <Badge variant="primary">{selectedStatuses.length}</Badge>
                  )}
                  <ChevronDown className="size-4 shrink-0 text-ink-muted" aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-56">
                <p className="px-1 pb-1 text-xs font-medium text-ink-faint">
                  {t('filters.status')}
                </p>
                <div className="space-y-1">
                  {STATUS_OPTIONS.map((status) => (
                    <div key={status} className="px-1 py-1">
                      <Checkbox
                        checked={selectedStatuses.includes(status)}
                        onCheckedChange={(checked) => toggleStatus(status, Boolean(checked))}
                        label={t(`status.${status}`)}
                      />
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            <div className="w-full sm:w-44">
              <Select value={dateRange ?? 'all'} onValueChange={changeDateRange}>
                <SelectTrigger aria-label={t('filters.date')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('dateRange.allDates', { ns: 'common' })}</SelectItem>
                  <SelectItem value="today">{t('dateRange.today', { ns: 'common' })}</SelectItem>
                  <SelectItem value="week">{t('dateRange.thisWeek', { ns: 'common' })}</SelectItem>
                  <SelectItem value="month">{t('dateRange.thisMonth', { ns: 'common' })}</SelectItem>
                  <SelectItem value="year">{t('dateRange.thisYear', { ns: 'common' })}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {hasActiveFilters && (
              <Button variant="ghost" onClick={clearFilters}>
                <X className="size-4" aria-hidden />
                {t('filters.clear')}
              </Button>
            )}
          </div>

          <div className="flex items-center gap-1 lg:ms-auto">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label={t('actions.columns')}
                  title={t('actions.columns')}
                >
                  <Columns3 className="size-4" aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56">
                <p className="px-1 pb-1 text-xs font-medium text-ink-faint">
                  {t('actions.columns')}
                </p>
                <div className="space-y-1">
                  {COLUMN_ORDER.filter((column) => column !== 'orderId').map((column) => (
                    <div key={column} className="px-1 py-1">
                      <Checkbox
                        checked={visibleColumns.has(column)}
                        onCheckedChange={(checked) => toggleColumn(column, Boolean(checked))}
                        label={t(`columns.${column}`)}
                      />
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
            <IconButton
              variant="secondary"
              size="icon"
              aria-label={
                density === 'compact'
                  ? t('actions.densityComfortable')
                  : t('actions.densityCompact')
              }
              title={
                density === 'compact'
                  ? t('actions.densityComfortable')
                  : t('actions.densityCompact')
              }
              onClick={toggleDensity}
            >
              {density === 'compact' ? (
                <Rows3 className="size-4" aria-hidden />
              ) : (
                <AlignJustify className="size-4" aria-hidden />
              )}
            </IconButton>
          </div>
        </div>
      </div>

      {ordersQuery.isError && ordersQuery.data && (
        <Banner
          tone="danger"
          title={t('error.refreshTitle')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void ordersQuery.refetch()}>
              {t('actions.retry')}
            </Button>
          }
        >
          {t('error.refreshDescription')}
        </Banner>
      )}

      {showSkeleton ? (
        <OrdersSkeleton />
      ) : showError ? (
        <ErrorState
          title={t('error.title')}
          description={t('error.description')}
          onRetry={() => void ordersQuery.refetch()}
          retryLabel={t('actions.retry')}
        />
      ) : isEmpty ? (
        <EmptyState
          icon={<Package className="size-5" aria-hidden />}
          title={t('empty.title')}
          description={
            hasActiveFilters ? t('empty.filteredDescription') : t('empty.description')
          }
          action={
            hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={clearFilters}>
                {t('empty.clearFilters')}
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => void ordersQuery.refetch()}>
                {t('actions.refresh')}
              </Button>
            )
          }
        />
      ) : (
        <>
          <div className="rounded-card border border-line bg-surface">
            <TableContainer className="hidden xl:block xl:overflow-x-visible">
              <Table className="w-full table-fixed text-[13px]">
                <TableHeader className="sticky top-0 z-10 [&_th]:bg-surface-sunken">
                  <tr>
                    <TableHead className="w-[4%] px-2">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(checked) => handleSelectAll(Boolean(checked))}
                        label={<span className="sr-only">{t('actions.selectAll')}</span>}
                      />
                    </TableHead>
                    {COLUMN_ORDER.map((column) => renderSortableHead(column))}
                    <TableHead className="w-[8%] px-2 text-end">
                      {t('columns.actions')}
                    </TableHead>
                  </tr>
                </TableHeader>
                <TableBody>
                  {sortedOrders.map((order) => (
                    <TableRow
                      key={order.id}
                      onClick={(event) => handleRowActivate(event, order.id)}
                      className={cn(
                        'cursor-pointer',
                        selectedOrders.has(order.id) && 'bg-brand-soft/40 hover:bg-brand-soft/60',
                      )}
                    >
                      <TableCell className={cn(cellClass, 'w-[4%]')}>
                        <Checkbox
                          checked={selectedOrders.has(order.id)}
                          onCheckedChange={() => toggleSelect(order.id)}
                          label={
                            <span className="sr-only">
                              {t('actions.selectOrder', {
                                order: order.platformOrderId || order.id,
                              })}
                            </span>
                          }
                        />
                      </TableCell>
                      {COLUMN_ORDER.filter((column) => visibleColumns.has(column)).map((column) =>
                        renderTableCell(order, column),
                      )}
                      <TableCell className={cn(cellClass, 'w-[8%]')}>
                        <div className="flex items-center justify-end gap-1">
                          {renderWhatsAppLink(order)}
                          {renderRowMenu(order)}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <div className="space-y-3 p-3 xl:hidden">
              <div className="flex items-center justify-between gap-2">
                <Checkbox
                  checked={allSelected}
                  onCheckedChange={(checked) => handleSelectAll(Boolean(checked))}
                  label={t('actions.selectAll')}
                />
                <span className="text-xs text-ink-muted">
                  {t('pagination.of', { loaded: sortedOrders.length, total })}
                </span>
              </div>

              {sortedOrders.map((order) => (
                <div
                  key={order.id}
                  onClick={(event) => handleRowActivate(event, order.id)}
                  className={cn(
                    'cursor-pointer rounded-card border border-line bg-surface p-3 transition-colors',
                    selectedOrders.has(order.id) && 'border-brand-600 bg-brand-soft/30',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <Checkbox
                      checked={selectedOrders.has(order.id)}
                      onCheckedChange={() => toggleSelect(order.id)}
                      label={
                        <span className="sr-only">
                          {t('actions.selectOrder', {
                            order: order.platformOrderId || order.id,
                          })}
                        </span>
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          dir="ltr"
                          aria-label={t('actions.openOrder', {
                            order: order.platformOrderId || order.id,
                          })}
                          onClick={(event) => {
                            event.stopPropagation()
                            openOrder(order.id)
                          }}
                          className="font-mono text-xs font-medium tabular text-brand-700 hover:underline dark:text-brand-300"
                        >
                          #{order.platformOrderId}
                        </button>
                        <time
                          dateTime={order.createdAt}
                          title={formatDateTime(order.createdAt, i18n.language)}
                          className="text-xs text-ink-faint"
                        >
                          {formatRelativeTime(order.createdAt, i18n.language)}
                        </time>
                      </div>
                      <p className="mt-1 truncate text-sm font-medium text-ink">
                        {order.customerName}
                      </p>
                      <p
                        dir="ltr"
                        className="truncate font-mono text-xs tabular text-ink-muted"
                      >
                        {formatPhone(order.customerPhone)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {renderWhatsAppLink(order)}
                      {renderRowMenu(order)}
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div className="col-span-2 min-w-0">
                      <p className="text-xs text-ink-faint">{t('columns.product')}</p>
                      <p className="truncate text-ink">
                        {order.productName}{' '}
                        <span className="tabular text-ink-muted">×{order.quantity}</span>
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-ink-faint">{t('columns.wilaya')}</p>
                      <p className="truncate text-ink">
                        {order.wilaya}
                        {order.commune ? `, ${order.commune}` : ''}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-ink-faint">{t('columns.total')}</p>
                      <p className="font-medium tabular text-ink">
                        {formatCurrency(order.totalAmount, i18n.language)}
                      </p>
                    </div>
                    {order.trackingNumber && (
                      <div className="col-span-2 min-w-0">
                        <p className="text-xs text-ink-faint">
                          {t('drawer.trackingNumber')}
                        </p>
                        <p
                          dir="ltr"
                          className="truncate font-mono text-xs tabular text-ink"
                        >
                          {order.trackingNumber}
                        </p>
                      </div>
                    )}
                    <div className="col-span-2 flex flex-wrap items-center gap-1.5">
                      {renderStatusBadges(order)}
                      {renderAgentBadge(order)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              {t('pagination.of', { loaded: sortedOrders.length, total })} ·{' '}
              {t('pagination.page', { page: cursorStack.length + 1 })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={goPrevPage}
                disabled={cursorStack.length === 0}
              >
                <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
                {t('pagination.previous')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={goNextPage}
                disabled={!pagination?.hasNextPage || !pagination?.nextCursor}
              >
                {t('pagination.next')}
                <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
            </div>
          </div>
        </>
      )}

      {selectedCount > 0 && (
        <>
          <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
            <div
              role="region"
              aria-label={t('subtitle', { count: selectedCount })}
              className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-card border border-line bg-surface p-2 shadow-pop"
            >
              <span className="px-2 text-sm font-semibold text-ink">
                {t('subtitle', { count: selectedCount })}
              </span>
              <Button
                size="sm"
                aria-label={t('actions.confirm')}
                title={t('actions.confirm')}
                disabled={actionPending}
                onClick={() =>
                  setConfirmAction({ kind: 'status', status: 'CONFIRMED', ids: selectedIds })
                }
              >
                <Check className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('actions.confirm')}</span>
              </Button>
              <Button
                size="sm"
                variant="danger"
                aria-label={t('actions.cancel')}
                title={t('actions.cancel')}
                disabled={actionPending}
                onClick={() =>
                  setConfirmAction({ kind: 'status', status: 'CANCELLED', ids: selectedIds })
                }
              >
                <XCircle className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('actions.cancel')}</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t('actions.pauseAgent')}
                title={t('actions.pauseAgent')}
                disabled={actionPending}
                onClick={() =>
                  setConfirmAction({ kind: 'hold', hold: true, ids: selectedIds })
                }
              >
                <Pause className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('actions.pauseAgent')}</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t('actions.resumeAgent')}
                title={t('actions.resumeAgent')}
                disabled={actionPending}
                onClick={() =>
                  setConfirmAction({ kind: 'hold', hold: false, ids: selectedIds })
                }
              >
                <Play className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('actions.resumeAgent')}</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t('actions.tracking')}
                title={t('actions.tracking')}
                disabled={actionPending}
                onClick={() => setTrackingTarget({ ids: selectedIds, source: 'bulk' })}
              >
                <Hash className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('actions.tracking')}</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t('actions.ship')}
                title={t('actions.ship')}
                disabled={actionPending}
                onClick={() => setShipTarget({ ids: selectedIds, source: 'bulk' })}
              >
                <Truck className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t('actions.ship')}</span>
              </Button>
              {singleSelectedOrder && (
                <a
                  href={formatWhatsAppUrl(singleSelectedOrder.customerPhone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('actions.whatsapp')}
                  title={t('actions.whatsapp')}
                  className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                >
                  <MessageCircle className="size-4" aria-hidden />
                  <span className="hidden sm:inline">{t('actions.whatsapp')}</span>
                </a>
              )}
              <IconButton
                aria-label={t('actions.clearSelection')}
                title={t('actions.clearSelection')}
                size="icon-sm"
                onClick={() => setSelectedOrders(new Set())}
              >
                <X aria-hidden />
              </IconButton>
            </div>
          </div>
          <div aria-hidden className="h-24" />
        </>
      )}

      <TrackingModal
        open={Boolean(trackingTarget)}
        orderCount={trackingTarget?.ids.length ?? 1}
        loading={bulkTracking.isPending}
        onClose={() => {
          if (!bulkTracking.isPending) setTrackingTarget(null)
        }}
        onConfirm={(trackingNumber, deliveryProvider) => {
          void handleTrackingConfirm(trackingNumber, deliveryProvider)
        }}
      />

      <ProviderShipModal
        open={Boolean(shipTarget)}
        orderIds={shipTarget?.ids ?? []}
        orderLabels={orderLabelById}
        onClose={() => setShipTarget(null)}
        onComplete={() => {
          if (shipTarget?.source === 'bulk') setSelectedOrders(new Set())
        }}
      />

      <Dialog
        open={Boolean(confirmAction)}
        onOpenChange={(next) => {
          if (!next && !isConfirmPending) setConfirmAction(null)
        }}
      >
        <DialogContent
          title={confirmTitle}
          description={confirmDescription}
          side="center"
        >
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={isConfirmPending}
              onClick={() => setConfirmAction(null)}
            >
              {t('confirm.cancel')}
            </Button>
            <Button
              variant={confirmDestination === 'CANCELLED' ? 'danger' : 'primary'}
              size="sm"
              loading={isConfirmPending}
              onClick={() => void handleConfirmAction()}
            >
              {t('confirm.confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <OrderDrawer
        orderId={orderParam}
        rowOrder={orderParam ? orders.find((order) => order.id === orderParam) ?? null : null}
        onClose={closeOrder}
        actionPending={actionPending}
        onConfirm={(order) =>
          void runStatus('CONFIRMED', [order.id], order.platformOrderId || order.id)
        }
        onCancel={(order) =>
          setConfirmAction({
            kind: 'status',
            status: 'CANCELLED',
            ids: [order.id],
            singleLabel: order.platformOrderId || order.id,
          })
        }
        onHold={(order, hold) =>
          void runHold(hold, [order.id], order.platformOrderId || order.id)
        }
        onTracking={(order) =>
          setTrackingTarget({ ids: [order.id], source: 'single' })
        }
        onShip={(order) => setShipTarget({ ids: [order.id], source: 'single' })}
      />
    </Page>
  )
}
