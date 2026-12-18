import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Ban,
  CheckCircle2,
  MessageCircle,
  MoreHorizontal,
  Search,
  ShoppingBag,
  Unlock,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../lib/api.js'
import { buildQuery, useBulkCustomerBlock, useCustomersInfinite } from '../../api/queries.js'
import type { Customer } from '../../api/types.js'
import { formatDate, formatPhone } from '../../lib/format.js'
import { useInfiniteScroll } from '../../lib/useInfiniteScroll.js'
import { Page } from '../../components/layout/Page.js'
import { DataTable, type DataTableColumn } from '../../components/data/DataTable.js'
import { DetailRow } from '../../components/data/DetailRow.js'
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DrawerContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
} from '../../components/primitives/index.js'

function formatWhatsAppUrl(phone: string): string {
  return `https://wa.me/${phone.replace(/[^0-9]/g, '')}`
}

export function Customers() {
  const { t, i18n } = useTranslation('customers')
  const { t: tc } = useTranslation('common')
  const navigate = useNavigate()

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [orderFilter, setOrderFilter] = useState<'all' | 'with_orders' | 'without_orders'>('all')
  const [selectedCustomers, setSelectedCustomers] = useState<Set<string>>(new Set())
  const [pendingBlock, setPendingBlock] = useState<{
    ids: string[]
    blocked: boolean
  } | null>(null)
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const queryParams = useMemo(
    () => ({
      search: search || undefined,
      orderFilter: orderFilter === 'all' ? undefined : orderFilter,
      limit: 20,
    }),
    [search, orderFilter],
  )

  const customersQuery = useCustomersInfinite(queryParams)
  const blockMutation = useBulkCustomerBlock()
  const customers = useMemo(
    () => customersQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [customersQuery.data],
  )
  const total = customersQuery.data?.pages[0]?.pagination.total ?? 0

  const loadMoreRef = useInfiniteScroll({
    hasNextPage: Boolean(customersQuery.hasNextPage),
    isFetchingNextPage: customersQuery.isFetchingNextPage,
    fetchNextPage: customersQuery.fetchNextPage,
  })

  useEffect(() => {
    setSelectedCustomers(new Set())
  }, [search, orderFilter])

  useEffect(() => {
    const handler = () => {
      void customersQuery.refetch()
      toast.success(t('toast.newOrder'))
    }
    window.addEventListener('order:created', handler)
    return () => window.removeEventListener('order:created', handler)
  }, [customersQuery, t])

  const selectedIds = useMemo(() => Array.from(selectedCustomers), [selectedCustomers])
  const allSelected = total > 0 && selectedCustomers.size >= total
  const selectedBlockedCount = customers.filter(
    (customer) => selectedCustomers.has(customer.id) && customer.blocked,
  ).length
  const majorityBlocked = selectedBlockedCount > selectedIds.length / 2

  const toggleSelect = (id: string) => {
    setSelectedCustomers((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSelectAll = async (checked: boolean) => {
    if (!checked) {
      setSelectedCustomers(new Set())
      return
    }
    if (total > 0 && customers.length >= total) {
      setSelectedCustomers(new Set(customers.map((customer) => customer.id)))
      return
    }
    try {
      const response = await api.get<{ ids: string[] }>(
        `/customers/ids${buildQuery({
          search: search || undefined,
          orderFilter: orderFilter === 'all' ? undefined : orderFilter,
        })}`,
      )
      setSelectedCustomers(new Set(response.ids))
    } catch {
      setSelectedCustomers(new Set(customers.map((customer) => customer.id)))
    }
  }

  const confirmBlock = async () => {
    if (!pendingBlock) return
    try {
      const result = await blockMutation.mutateAsync({
        customerIds: pendingBlock.ids,
        blocked: pendingBlock.blocked,
      })
      toast.success(
        pendingBlock.blocked
          ? t('toast.blocked', { count: result.count })
          : t('toast.unblocked', { count: result.count }),
      )
      setSelectedCustomers((previous) => {
        const next = new Set(previous)
        for (const id of pendingBlock.ids) next.delete(id)
        return next
      })
      setPendingBlock(null)
    } catch {
      toast.error(tc('updateError'))
    }
  }

  const rowMenu = (customer: Customer) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          aria-label={t('actions.menu')}
          title={t('actions.menu')}
          size="icon-sm"
        >
          <MoreHorizontal aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() => window.open(formatWhatsAppUrl(customer.phone), '_blank')}
        >
          <MessageCircle className="size-4" aria-hidden />
          {tc('whatsapp')}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            navigate(`/dashboard/orders?search=${encodeURIComponent(customer.phone)}`)
          }
        >
          <ShoppingBag className="size-4" aria-hidden />
          {t('actions.viewOrders')}
        </DropdownMenuItem>
        <DropdownMenuItem
          danger={!customer.blocked}
          onSelect={() => setPendingBlock({ ids: [customer.id], blocked: !customer.blocked })}
        >
          {customer.blocked ? (
            <Unlock className="size-4" aria-hidden />
          ) : (
            <Ban className="size-4" aria-hidden />
          )}
          {customer.blocked ? t('actions.unblock') : t('actions.block')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const columns: DataTableColumn<Customer>[] = [
    {
      key: 'client',
      header: t('columns.client'),
      width: 'w-[24%]',
      sortKey: 'client',
      render: (customer) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="truncate text-sm font-medium text-ink">{customer.name || '—'}</p>
            {customer.blocked && (
              <Badge variant="danger" className="gap-1">
                <Ban className="size-3" aria-hidden />
                {t('blocked')}
              </Badge>
            )}
          </div>
          <p dir="ltr" className="truncate font-mono text-xs tabular text-ink-muted">
            {formatPhone(customer.phone)}
          </p>
        </div>
      ),
    },
    {
      key: 'confirmed',
      header: t('columns.confirmed'),
      width: 'w-[10%]',
      align: 'center',
      sortKey: 'confirmed',
      render: (customer) => (
        <Badge variant={customer.confirmedOrders > 0 ? 'success' : 'neutral'}>
          {customer.confirmedOrders}
        </Badge>
      ),
    },
    {
      key: 'cancelled',
      header: t('columns.cancelled'),
      width: 'w-[10%]',
      align: 'center',
      sortKey: 'cancelled',
      render: (customer) => (
        <Badge variant={customer.cancelledOrders > 0 ? 'danger' : 'neutral'}>
          {customer.cancelledOrders}
        </Badge>
      ),
    },
    {
      key: 'total',
      header: t('columns.total'),
      width: 'w-[10%]',
      align: 'center',
      sortKey: 'total',
      render: (customer) => (
        <Badge variant={customer._count.orders > 0 ? 'info' : 'neutral'}>
          {customer._count.orders}
        </Badge>
      ),
    },
    {
      key: 'since',
      header: t('columns.since'),
      width: 'w-[18%]',
      sortKey: 'since',
      render: (customer) => (
        <span className="text-xs text-ink-muted">
          {formatDate(customer.createdAt, i18n.language)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: t('columns.actions'),
      width: 'w-[8%]',
      align: 'end',
      render: (customer) => <div className="flex justify-end">{rowMenu(customer)}</div>,
    },
  ]

  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'since', dir: 'desc' })
  const sortedCustomers = useMemo(() => {
    const collator = new Intl.Collator(i18n.language || 'fr', {
      numeric: true,
      sensitivity: 'base',
    })
    const factor = sort.dir === 'asc' ? 1 : -1
    return [...customers].sort((a, b) => {
      let primary = 0
      switch (sort.key) {
        case 'client':
          primary = collator.compare(a.name || a.phone, b.name || b.phone)
          break
        case 'confirmed':
          primary = a.confirmedOrders - b.confirmedOrders
          break
        case 'cancelled':
          primary = a.cancelledOrders - b.cancelledOrders
          break
        case 'total':
          primary = a._count.orders - b._count.orders
          break
        case 'since':
        default:
          primary = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          break
      }
      if (primary !== 0) return primary * factor
      return collator.compare(a.id, b.id) * factor
    })
  }, [customers, sort, i18n.language])

  const toggleSort = (key: string) => {
    setSort((previous) =>
      previous.key === key
        ? { key, dir: previous.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'since' || key === 'client' ? 'desc' : 'asc' },
    )
  }

  const mobileHeader = (
    <div className="flex items-center justify-between gap-2">
      <Checkbox
        checked={allSelected}
        onCheckedChange={(checked) => void handleSelectAll(Boolean(checked))}
        label={tc('selectAll')}
      />
      <span className="text-xs text-ink-muted">
        {t('subtitle', { count: total })}
      </span>
    </div>
  )

  return (
    <Page stickyTableHeader title={t('title')} description={t('subtitle', { count: total })}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
              aria-hidden
            />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={tc('search')}
              aria-label={t('filters.label')}
              className="ps-9"
            />
          </div>
          <div className="w-full sm:w-48">
            <Select
              value={orderFilter}
              onValueChange={(value) =>
                setOrderFilter(value as 'all' | 'with_orders' | 'without_orders')
              }
            >
              <SelectTrigger aria-label={t('filters.label')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allClients')}</SelectItem>
                <SelectItem value="with_orders">{t('filters.withOrders')}</SelectItem>
                <SelectItem value="without_orders">{t('filters.withoutOrders')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {customersQuery.isPending ? (
        <div className="space-y-3 rounded-card border border-line bg-surface p-4">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4">
              <Skeleton className="h-4 w-4" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
          ))}
        </div>
      ) : customersQuery.isError ? (
        <ErrorState
          title={tc('loadError')}
          onRetry={() => void customersQuery.refetch()}
          retryLabel={tc('retry')}
        />
      ) : sortedCustomers.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="size-5" />}
          title={tc('noResults')}
          description={t('emptyDescription')}
          action={
            (search || orderFilter !== 'all') ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchInput('')
                  setSearch('')
                  setOrderFilter('all')
                }}
              >
                {tc('clear')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
                    <DataTable
            caption={t('title')}
            columns={columns}
            rows={sortedCustomers}
            getRowId={(customer) => customer.id}
            onRowClick={(customer) => setSelectedCustomer(customer)}
            sort={sort}
            onSort={toggleSort}
            selectedIds={selectedCustomers}
            allSelected={allSelected}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={(checked) => void handleSelectAll(checked)}
            selectAllLabel={tc('selectAll')}
            selectRowLabel={(customer) => t('actions.selectCustomer', { name: customer.name || customer.phone })}
            mobileHeader={mobileHeader}
            renderMobileCard={(customer) => (
              <div className="space-y-3">
                <div className="flex items-start gap-2">
                  <Checkbox
                    checked={selectedCustomers.has(customer.id)}
                    onCheckedChange={() => toggleSelect(customer.id)}
                    label={
                      <span className="sr-only">
                        {t('actions.selectCustomer', { name: customer.name || customer.phone })}
                      </span>
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-sm font-medium text-ink">
                        {customer.name || '—'}
                      </p>
                      {customer.blocked && (
                        <Badge variant="danger" className="gap-1">
                          <Ban className="size-3" aria-hidden />
                          {t('blocked')}
                        </Badge>
                      )}
                    </div>
                    <p dir="ltr" className="font-mono text-xs tabular text-ink-muted">
                      {formatPhone(customer.phone)}
                    </p>
                  </div>
                  {rowMenu(customer)}
                </div>
                <div className="grid grid-cols-3 gap-2 ps-7">
                  <div>
                    <p className="text-xs text-ink-faint">{t('columns.confirmed')}</p>
                    <p className="font-mono text-sm font-medium tabular text-ink">
                      {customer.confirmedOrders}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-faint">{t('columns.cancelled')}</p>
                    <p className="font-mono text-sm font-medium tabular text-ink">
                      {customer.cancelledOrders}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-faint">{t('columns.total')}</p>
                    <p className="font-mono text-sm font-medium tabular text-ink">
                      {customer._count.orders}
                    </p>
                  </div>
                </div>
                <p className="ps-7 text-xs text-ink-muted">
                  {t('columns.since')} · {formatDate(customer.createdAt, i18n.language)}
                </p>
              </div>
            )}
          />

          <div
            ref={loadMoreRef}
            className="flex min-h-10 items-center justify-center py-2"
            aria-live="polite"
          >
            {customersQuery.isFetchingNextPage ? (
              <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
                <Spinner className="size-4" />
                {tc('loading')}
              </span>
            ) : !customersQuery.hasNextPage && sortedCustomers.length > 0 ? (
              <span className="text-xs text-ink-faint">
                {t('paginationEnd', { total })}
              </span>
            ) : null}
          </div>
        </>
      )}

      {selectedIds.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
          <div
            role="region"
            aria-label={t('subtitle', { count: selectedIds.length })}
            className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-card border border-line bg-surface p-2 shadow-pop"
          >
            <span className="px-2 text-sm font-semibold text-ink">
              {t('subtitle', { count: selectedIds.length })}
            </span>
            <Button
              size="sm"
              variant={majorityBlocked ? 'secondary' : 'danger'}
              loading={blockMutation.isPending}
              onClick={() =>
                setPendingBlock({ ids: selectedIds, blocked: !majorityBlocked })
              }
            >
              {majorityBlocked ? (
                <Unlock className="size-4" aria-hidden />
              ) : (
                <Ban className="size-4" aria-hidden />
              )}
              {majorityBlocked ? t('actions.unblock') : t('actions.block')}
            </Button>
            <IconButton
              aria-label={tc('deselect')}
              title={tc('deselect')}
              size="icon-sm"
              onClick={() => setSelectedCustomers(new Set())}
            >
              <X aria-hidden />
            </IconButton>
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(pendingBlock)}
        onOpenChange={(open) => {
          if (!open && !blockMutation.isPending) setPendingBlock(null)
        }}
      >
        <DialogContent
          title={
            pendingBlock?.blocked
              ? t('confirm.blockTitle', { count: pendingBlock.ids.length })
              : t('confirm.unblockTitle', { count: pendingBlock?.ids.length ?? 0 })
          }
          description={
            pendingBlock?.blocked
              ? t('confirm.blockDescription')
              : t('confirm.unblockDescription')
          }
          side="center"
        >
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={blockMutation.isPending}
              onClick={() => setPendingBlock(null)}
            >
              {tc('cancel')}
            </Button>
            <Button
              variant={pendingBlock?.blocked ? 'danger' : 'primary'}
              size="sm"
              loading={blockMutation.isPending}
              onClick={() => void confirmBlock()}
            >
              {pendingBlock?.blocked ? t('actions.block') : t('actions.unblock')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedCustomer)}
        onOpenChange={(open) => {
          if (!open) setSelectedCustomer(null)
        }}
      >
        <DrawerContent
          title={selectedCustomer ? selectedCustomer.name || selectedCustomer.phone : ''}
          description={t('drawer.description')}
        >
          {selectedCustomer && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={selectedCustomer.blocked ? 'danger' : 'success'} className="gap-1">
                  {selectedCustomer.blocked && <Ban className="size-3" aria-hidden />}
                  {selectedCustomer.blocked ? t('blocked') : t('active')}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => window.open(formatWhatsAppUrl(selectedCustomer.phone), '_blank')}
                >
                  <MessageCircle className="size-4" aria-hidden />
                  {tc('whatsapp')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const phone = selectedCustomer.phone
                    setSelectedCustomer(null)
                    navigate(`/dashboard/orders?search=${encodeURIComponent(phone)}`)
                  }}
                >
                  <ShoppingBag className="size-4" aria-hidden />
                  {t('actions.viewOrders')}
                </Button>
                <Button
                  variant={selectedCustomer.blocked ? 'secondary' : 'danger'}
                  size="sm"
                  onClick={() => {
                    const customer = selectedCustomer
                    setSelectedCustomer(null)
                    setPendingBlock({ ids: [customer.id], blocked: !customer.blocked })
                  }}
                >
                  {selectedCustomer.blocked ? (
                    <Unlock className="size-4" aria-hidden />
                  ) : (
                    <Ban className="size-4" aria-hidden />
                  )}
                  {selectedCustomer.blocked ? t('actions.unblock') : t('actions.block')}
                </Button>
              </div>
              <dl className="rounded-card border border-line px-3">
                <DetailRow label={t('columns.client')}>{selectedCustomer.name || '—'}</DetailRow>
                <DetailRow label={t('columns.phone')}>
                  <span dir="ltr" className="font-mono text-xs tabular">
                    {formatPhone(selectedCustomer.phone)}
                  </span>
                </DetailRow>
                <DetailRow label={t('columns.confirmed')}>{selectedCustomer.confirmedOrders}</DetailRow>
                <DetailRow label={t('columns.cancelled')}>{selectedCustomer.cancelledOrders}</DetailRow>
                <DetailRow label={t('columns.total')}>{selectedCustomer._count.orders}</DetailRow>
                <DetailRow label={t('columns.since')}>
                  {formatDate(selectedCustomer.createdAt, i18n.language)}
                </DetailRow>
              </dl>
            </div>
          )}
        </DrawerContent>
      </Dialog>
    </Page>
  )
}
