import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, MessageCircle, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../lib/api.js'
import {
  buildQuery,
  useEscalationsInfinite,
  useResolveAllEscalations,
  useResolveEscalation,
  useResolveSelectedEscalations,
} from '../../api/queries.js'
import type { Escalation } from '../../api/types.js'
import { escalationReasonLabel } from '../../lib/escalationReason.js'
import { formatDateTime, formatPhone, formatRelativeTime } from '../../lib/format.js'
import { useInfiniteScroll } from '../../lib/useInfiniteScroll.js'
import { Page } from '../../components/layout/Page.js'
import { DataTable, type DataTableColumn } from '../../components/data/DataTable.js'
import { DetailRow } from '../../components/data/DetailRow.js'
import {
  Badge,
  Button,
  buttonVariants,
  Checkbox,
  Dialog,
  DrawerContent,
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

type EscalationFilter = 'all' | 'pending' | 'taken_over'

function formatWhatsAppUrl(phone: string): string {
  return `https://wa.me/${phone.replace(/[^0-9]/g, '')}`
}

export function Escalations() {
  const { t, i18n } = useTranslation('escalations')
  const { t: tc } = useTranslation('common')

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<EscalationFilter>('all')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const [selectedEscalation, setSelectedEscalation] = useState<Escalation | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const queryParams = useMemo(
    () => ({
      search: search || undefined,
      filter: filter === 'all' ? undefined : filter,
      limit: 20,
    }),
    [search, filter],
  )

  const escalationsQuery = useEscalationsInfinite(queryParams)
  const resolveMutation = useResolveEscalation()
  const resolveSelectedMutation = useResolveSelectedEscalations()
  const resolveAllMutation = useResolveAllEscalations()

  const escalations = useMemo(
    () => escalationsQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [escalationsQuery.data],
  )
  const total = escalationsQuery.data?.pages[0]?.pagination.total ?? escalations.length

  const loadMoreRef = useInfiniteScroll({
    hasNextPage: Boolean(escalationsQuery.hasNextPage),
    isFetchingNextPage: escalationsQuery.isFetchingNextPage,
    fetchNextPage: escalationsQuery.fetchNextPage,
  })

  useEffect(() => {
    setSelectedIds(new Set())
  }, [search, filter])

  const selectedList = useMemo(() => Array.from(selectedIds), [selectedIds])
  const allSelected = total > 0 && selectedIds.size >= total

  const toggleSelect = (id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSelectAll = async (checked: boolean) => {
    if (!checked) {
      setSelectedIds(new Set())
      return
    }
    if (total > 0 && escalations.length >= total) {
      setSelectedIds(new Set(escalations.map((escalation) => escalation.id)))
      return
    }
    try {
      const response = await api.get<{ ids: string[] }>(
        `/escalations/ids${buildQuery({
          search: search || undefined,
          filter: filter === 'all' ? undefined : filter,
        })}`,
      )
      setSelectedIds(new Set(response.ids))
    } catch {
      setSelectedIds(new Set(escalations.map((escalation) => escalation.id)))
    }
  }

  const handleResolve = async (id: string) => {
    setResolvingId(id)
    try {
      await resolveMutation.mutateAsync(id)
      toast.success(t('resolved'))
    } catch {
      toast.error(t('resolveError'))
    } finally {
      setResolvingId(null)
    }
  }

  const handleResolveSelected = async () => {
    if (selectedList.length === 0) return
    try {
      const result = await resolveSelectedMutation.mutateAsync(selectedList)
      if (result.resolved > 0) toast.success(t('bulkResolved', { count: result.resolved }))
      if (result.failed > 0) toast.error(t('bulkError'))
      setSelectedIds(new Set())
    } catch {
      toast.error(t('resolveError'))
    }
  }

  const handleResolveAll = async () => {
    try {
      await resolveAllMutation.mutateAsync()
      toast.success(t('allResolved'))
    } catch {
      toast.error(t('resolveError'))
    }
  }

  const lastMessage = (escalation: Escalation) => escalation.messages[0]?.content || '—'
  const reason = (escalation: Escalation) =>
    escalation.escalationReason ? escalationReasonLabel(t, escalation.escalationReason) : '—'
  const hasActiveFilters = Boolean(search || filter !== 'all')

  const columns: DataTableColumn<Escalation>[] = [
    {
      key: 'client',
      header: t('columns.client'),
      width: 'w-[19%]',
      render: (escalation) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink">
            {escalation.customer.name || '—'}
          </p>
          <p dir="ltr" className="truncate font-mono text-xs tabular text-ink-muted">
            {formatPhone(escalation.customer.phone)}
          </p>
        </div>
      ),
    },
    {
      key: 'lastMessage',
      header: t('columns.lastMessage'),
      width: 'w-[23%]',
      render: (escalation) => (
        <p className="line-clamp-2 text-sm text-ink-secondary">{lastMessage(escalation)}</p>
      ),
    },
    {
      key: 'reason',
      header: t('columns.reason'),
      width: 'w-[16%]',
      render: (escalation) => (
        <p className="line-clamp-2 text-sm text-ink-secondary">{reason(escalation)}</p>
      ),
    },
    {
      key: 'status',
      header: t('columns.status'),
      width: 'w-[13%]',
      render: (escalation) => (
        <Badge variant={escalation.takenOverByHuman ? 'info' : 'warning'}>
          {escalation.takenOverByHuman ? t('status.takenOver') : t('status.pending')}
        </Badge>
      ),
    },
    {
      key: 'since',
      header: t('columns.since'),
      width: 'w-[13%]',
      render: (escalation) =>
        escalation.escalatedAt ? (
          <time
            dateTime={escalation.escalatedAt}
            title={formatDateTime(escalation.escalatedAt, i18n.language)}
            className="font-mono text-xs text-ink-muted"
          >
            {formatRelativeTime(escalation.escalatedAt, i18n.language)}
          </time>
        ) : (
          <span className="text-xs text-ink-faint">—</span>
        ),
    },
    {
      key: 'actions',
      header: t('columns.actions'),
      width: 'w-[13%]',
      align: 'end',
      render: (escalation) => (
        <div className="flex items-center justify-end gap-1.5">
          <a
            href={formatWhatsAppUrl(escalation.customerPhone)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={tc('whatsapp')}
            title={tc('whatsapp')}
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            <MessageCircle className="size-3.5" aria-hidden />
            <span className="hidden 2xl:inline">{tc('whatsapp')}</span>
          </a>
          <Button
            variant="soft"
            size="sm"
            loading={resolvingId === escalation.id}
            onClick={() => void handleResolve(escalation.id)}
          >
            {t('resolve')}
          </Button>
        </div>
      ),
    },
  ]

  const mobileHeader = (
    <div className="flex items-center justify-between gap-2">
      <Checkbox
        checked={allSelected}
        onCheckedChange={(checked) => void handleSelectAll(Boolean(checked))}
        label={tc('selectAll')}
      />
      <span className="text-xs text-ink-muted">{t('openCount', { count: total })}</span>
    </div>
  )

  return (
    <Page
      stickyTableHeader
      title={t('title')}
      description={t('openCount', { count: total })}
      actions={
        escalations.length > 0 ? (
          <Button
            variant="secondary"
            size="sm"
            loading={resolveAllMutation.isPending}
            onClick={() => void handleResolveAll()}
          >
            <CheckCircle2 className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t('resolveAll')}</span>
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-xs">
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
        <div className="w-full sm:w-48">
          <Select
            value={filter}
            onValueChange={(value) => setFilter(value as EscalationFilter)}
          >
            <SelectTrigger aria-label={t('filters.status')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.all')}</SelectItem>
              <SelectItem value="pending">{t('filters.pending')}</SelectItem>
              <SelectItem value="taken_over">{t('filters.takenOver')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {escalationsQuery.isPending ? (
        <div className="space-y-3 rounded-card border border-line bg-surface p-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4">
              <Skeleton className="h-4 w-4" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      ) : escalationsQuery.isError ? (
        <ErrorState
          title={tc('loadError')}
          onRetry={() => void escalationsQuery.refetch()}
          retryLabel={tc('retry')}
        />
      ) : escalations.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="size-5" />}
          title={hasActiveFilters ? tc('noResults') : t('empty')}
          description={hasActiveFilters ? undefined : t('emptyDescription')}
          action={
            hasActiveFilters ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchInput('')
                  setSearch('')
                  setFilter('all')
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
            rows={escalations}
            getRowId={(escalation) => escalation.id}
            onRowClick={(escalation) => setSelectedEscalation(escalation)}
            selectedIds={selectedIds}
            allSelected={allSelected}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={(checked) => void handleSelectAll(checked)}
            selectAllLabel={tc('selectAll')}
            selectRowLabel={(escalation) =>
              t('actions.selectEscalation', {
                name: escalation.customer.name || escalation.customer.phone,
              })
            }
            mobileHeader={mobileHeader}
            renderMobileCard={(escalation) => (
              <div className="space-y-3">
                <div className="flex items-start gap-2">
                  <Checkbox
                    checked={selectedIds.has(escalation.id)}
                    onCheckedChange={() => toggleSelect(escalation.id)}
                    label={
                      <span className="sr-only">
                        {t('actions.selectEscalation', {
                          name: escalation.customer.name || escalation.customer.phone,
                        })}
                      </span>
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">
                      {escalation.customer.name || '—'}
                    </p>
                    <p dir="ltr" className="font-mono text-xs tabular text-ink-muted">
                      {formatPhone(escalation.customer.phone)}
                    </p>
                  </div>
                  <Badge variant={escalation.takenOverByHuman ? 'info' : 'warning'}>
                    {escalation.takenOverByHuman ? t('status.takenOver') : t('status.pending')}
                  </Badge>
                </div>
                {escalation.escalationReason && (
                  <p className="ps-7 text-sm font-medium text-ink">{reason(escalation)}</p>
                )}
                {lastMessage(escalation) !== '—' && (
                  <p className="ps-7 line-clamp-3 text-sm text-ink-secondary">
                    {lastMessage(escalation)}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 ps-7">
                  {escalation.escalatedAt ? (
                    <time
                      dateTime={escalation.escalatedAt}
                      title={formatDateTime(escalation.escalatedAt, i18n.language)}
                      className="font-mono text-xs text-ink-faint"
                    >
                      {formatRelativeTime(escalation.escalatedAt, i18n.language)}
                    </time>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-1.5">
                    <a
                      href={formatWhatsAppUrl(escalation.customerPhone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={tc('whatsapp')}
                      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                    >
                      <MessageCircle className="size-3.5" aria-hidden />
                    </a>
                    <Button
                      variant="soft"
                      size="sm"
                      loading={resolvingId === escalation.id}
                      onClick={() => void handleResolve(escalation.id)}
                    >
                      {t('resolve')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          />

          <div
            ref={loadMoreRef}
            className="flex min-h-10 items-center justify-center py-2"
            aria-live="polite"
          >
            {escalationsQuery.isFetchingNextPage ? (
              <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
                <Spinner className="size-4" />
                {tc('loading')}
              </span>
            ) : !escalationsQuery.hasNextPage && escalations.length > 0 ? (
              <span className="text-xs text-ink-faint">
                {t('paginationEnd', { total })}
              </span>
            ) : null}
          </div>
        </>
      )}

      {selectedList.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
          <div
            role="region"
            aria-label={t('actions.selectEscalation', { name: `${selectedList.length}` })}
            className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-card border border-line bg-surface p-2 shadow-pop"
          >
            <span className="px-2 text-sm font-semibold text-ink">
              {t('openCount', { count: selectedList.length })}
            </span>
            <Button
              size="sm"
              variant="primary"
              loading={resolveSelectedMutation.isPending}
              onClick={() => void handleResolveSelected()}
            >
              <CheckCircle2 className="size-4" aria-hidden />
              {t('actions.resolveSelected')}
            </Button>
            <IconButton
              aria-label={tc('deselect')}
              title={tc('deselect')}
              size="icon-sm"
              onClick={() => setSelectedIds(new Set())}
            >
              <X aria-hidden />
            </IconButton>
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(selectedEscalation)}
        onOpenChange={(open) => {
          if (!open) setSelectedEscalation(null)
        }}
      >
        <DrawerContent
          title={
            selectedEscalation
              ? selectedEscalation.customer.name || selectedEscalation.customer.phone
              : ''
          }
          description={t('drawer.description')}
        >
          {selectedEscalation && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={selectedEscalation.takenOverByHuman ? 'info' : 'warning'}>
                  {selectedEscalation.takenOverByHuman
                    ? t('status.takenOver')
                    : t('status.pending')}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={formatWhatsAppUrl(selectedEscalation.customerPhone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  <MessageCircle className="size-3.5" aria-hidden />
                  {tc('whatsapp')}
                </a>
                <Button
                  variant="primary"
                  size="sm"
                  loading={resolvingId === selectedEscalation.id}
                  onClick={() => {
                    const id = selectedEscalation.id
                    void handleResolve(id).then(() => setSelectedEscalation(null))
                  }}
                >
                  <CheckCircle2 className="size-4" aria-hidden />
                  {t('resolve')}
                </Button>
              </div>
              <dl className="rounded-card border border-line px-3">
                <DetailRow label={t('columns.client')}>
                  {selectedEscalation.customer.name || '—'}
                </DetailRow>
                <DetailRow label={t('columns.phone')}>
                  <span dir="ltr" className="font-mono text-xs tabular">
                    {formatPhone(selectedEscalation.customer.phone)}
                  </span>
                </DetailRow>
                <DetailRow label={t('columns.reason')}>{reason(selectedEscalation)}</DetailRow>
                <DetailRow label={t('columns.since')}>
                  {selectedEscalation.escalatedAt
                    ? formatDateTime(selectedEscalation.escalatedAt, i18n.language)
                    : '—'}
                </DetailRow>
              </dl>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                  {t('columns.lastMessage')}
                </p>
                <p className="whitespace-pre-wrap rounded-card border border-line bg-surface-sunken p-3 text-sm text-ink">
                  {lastMessage(selectedEscalation)}
                </p>
              </div>
            </div>
          )}
        </DrawerContent>
      </Dialog>
    </Page>
  )
}
