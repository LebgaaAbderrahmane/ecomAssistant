import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, MessageCircle, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import {
  useEscalationsInfinite,
  useResolveAllEscalations,
  useResolveEscalation,
} from '../../api/queries.js'
import type { Escalation } from '../../api/types.js'
import { formatDateTime, formatPhone, formatRelativeTime } from '../../lib/format.js'
import { useInfiniteScroll } from '../../lib/useInfiniteScroll.js'
import { Page } from '../../components/layout/Page.js'
import { DataTable, type DataTableColumn } from '../../components/data/DataTable.js'
import {
  Badge,
  Button,
  buttonVariants,
  EmptyState,
  ErrorState,
  Skeleton,
  Spinner,
} from '../../components/primitives/index.js'

function formatWhatsAppUrl(phone: string): string {
  return `https://wa.me/${phone.replace(/[^0-9]/g, '')}`
}

export function Escalations() {
  const { t, i18n } = useTranslation('escalations')
  const { t: tc } = useTranslation('common')

  const escalationsQuery = useEscalationsInfinite({ limit: 20 })
  const resolveMutation = useResolveEscalation()
  const resolveAllMutation = useResolveAllEscalations()
  const [resolvingId, setResolvingId] = useState<string | null>(null)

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

  const handleResolveAll = async () => {
    try {
      await resolveAllMutation.mutateAsync()
      toast.success(t('allResolved'))
    } catch {
      toast.error(t('resolveError'))
    }
  }

  const lastMessage = (escalation: Escalation) => escalation.messages[0]?.content || '—'

  const columns: DataTableColumn<Escalation>[] = [
    {
      key: 'client',
      header: t('columns.client'),
      width: 'w-[22%]',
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
      width: 'w-[38%]',
      render: (escalation) => (
        <p className="line-clamp-2 text-sm text-ink-secondary">{lastMessage(escalation)}</p>
      ),
    },
    {
      key: 'status',
      header: t('columns.status'),
      width: 'w-[14%]',
      render: (escalation) => (
        <Badge variant={escalation.takenOverByHuman ? 'info' : 'warning'}>
          {escalation.takenOverByHuman ? t('status.takenOver') : t('status.pending')}
        </Badge>
      ),
    },
    {
      key: 'since',
      header: t('columns.since'),
      width: 'w-[14%]',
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
      width: 'w-[12%]',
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

  return (
    <Page
      title={t('title')}
      description={t('openCount', { count: total })}
      actions={
        <>
          {escalations.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              loading={resolveAllMutation.isPending}
              onClick={() => void handleResolveAll()}
            >
              <CheckCircle2 className="size-4" aria-hidden />
              {t('resolveAll')}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void escalationsQuery.refetch()}
            disabled={escalationsQuery.isFetching}
          >
            <RefreshCw
              className={escalationsQuery.isFetching ? 'size-4 animate-spin' : 'size-4'}
              aria-hidden
            />
            {tc('refresh')}
          </Button>
        </>
      }
    >
      {escalationsQuery.isPending ? (
        <div className="space-y-3 rounded-card border border-line bg-surface p-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4">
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
          title={t('empty')}
          description={t('emptyDescription')}
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={escalations}
            getRowId={(escalation) => escalation.id}
            renderMobileCard={(escalation) => (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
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
                {lastMessage(escalation) !== '—' && (
                  <p className="line-clamp-3 text-sm text-ink-secondary">
                    {lastMessage(escalation)}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2">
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
    </Page>
  )
}
