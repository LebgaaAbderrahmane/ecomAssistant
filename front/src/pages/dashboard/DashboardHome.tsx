import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Info,
  Package,
  PackageOpen,
  RefreshCw,
  Smartphone,
  type LucideIcon,
} from 'lucide-react'
import { api } from '../../lib/api.js'
import { useAuth } from '../../lib/auth.js'
import { cn } from '../../lib/cn.js'
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatPhone,
  formatRelativeTime,
} from '../../lib/format.js'
import {
  queryKeys,
  useAgentConfig,
  useProducts,
  useWhatsAppStatus,
} from '../../api/queries.js'
import type { DashboardAttentionItem, DashboardSummary, Order } from '../../api/types.js'
import { Page } from '../../components/layout/Page.js'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  IconButton,
  Skeleton,
  StatusBadge,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/primitives/index.js'

const severityOrder: Record<string, number> = { danger: 0, warning: 1, info: 2 }

const severityIcon: Record<string, LucideIcon> = {
  danger: AlertTriangle,
  warning: AlertCircle,
  info: Info,
}

function severityTone(severity: DashboardAttentionItem['severity']): string {
  if (severity === 'danger') return 'bg-danger-soft text-danger'
  if (severity === 'info') return 'bg-info-soft text-info'
  return 'bg-signal-soft text-signal'
}

function attentionActionKey(kind: string): string {
  const normalized = kind.toLowerCase()
  if (normalized.includes('escalat')) return 'escalation'
  if (normalized.includes('whatsapp') || normalized.includes('session')) return 'whatsapp'
  if (normalized.includes('turn') || normalized.includes('fail') || normalized.includes('error')) return 'failedTurn'
  if (normalized.includes('order') || normalized.includes('pending') || normalized.includes('answer')) return 'order'
  return 'open'
}

function orderHref(order: Order): string {
  return `/dashboard/orders?search=${encodeURIComponent(order.platformOrderId || order.id)}`
}

function formatCount(value: number, language: string | undefined): string {
  return new Intl.NumberFormat(language || 'fr', { maximumFractionDigits: 0 }).format(value)
}

function formatDuration(seconds: number, language: string | undefined, t: TFunction): string {
  const total = Math.max(0, Math.round(seconds))
  if (total >= 3600) {
    const hours = new Intl.NumberFormat(language || 'fr', { maximumFractionDigits: 1 }).format(total / 3600)
    return t('pulse.duration.hours', { value: hours })
  }
  if (total >= 60) {
    return t('pulse.duration.minutes', { value: formatCount(total / 60, language) })
  }
  return t('pulse.duration.seconds', { value: formatCount(total, language) })
}

function OverviewSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">{label}</span>
      <Card className="p-0">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
          <div className="space-y-1.5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3">
              <Skeleton className="size-7 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-2/3 max-w-xs" />
                <Skeleton className="h-3 w-1/2 max-w-48" />
              </div>
              <Skeleton className="h-8 w-24 shrink-0" />
            </div>
          ))}
        </div>
      </Card>
      <Card className="px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-28" />
        </div>
      </Card>
      <Card>
        <div className="mb-4 flex items-center justify-between gap-3">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="flex items-center gap-4">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

function AttentionCard({
  items,
  showAll,
  onToggle,
  language,
  t,
}: {
  items: DashboardAttentionItem[]
  showAll: boolean
  onToggle: () => void
  language: string | undefined
  t: TFunction
}) {
  const visible = showAll ? items : items.slice(0, 5)
  const hasMore = items.length > 5
  const hasDanger = items.some((item) => item.severity === 'danger')

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
        <div>
          <h2 className="text-base font-semibold text-ink">{t('attention.title')}</h2>
          <p className="mt-0.5 text-[13px] text-ink-muted">{t('attention.description')}</p>
        </div>
        {items.length > 0 && (
          <Badge variant={hasDanger ? 'danger' : 'warning'}>
            {t('attention.count', { count: items.length })}
          </Badge>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="size-5" />}
          title={t('attention.emptyTitle')}
          description={t('attention.emptyDescription')}
          className="py-8"
        />
      ) : (
        <>
          <ul>
            {visible.map((item) => {
              const Icon = severityIcon[item.severity] ?? Info
              const ageIso =
                typeof item.ageSeconds === 'number'
                  ? new Date(Date.now() - item.ageSeconds * 1000).toISOString()
                  : null
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start gap-3 border-b border-line-light px-4 py-3 last:border-0 sm:flex-nowrap sm:px-5"
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
                      severityTone(item.severity),
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-ink">{item.title}</p>
                      <span className="sr-only">{t(`attention.severity.${item.severity}`)}</span>
                    </div>
                    {item.context && <p className="mt-0.5 text-[13px] text-ink-muted">{item.context}</p>}
                  </div>
                  <div className="flex w-full shrink-0 items-center justify-between gap-3 sm:w-auto sm:justify-end">
                    {ageIso && (
                      <time
                        dateTime={ageIso}
                        title={formatDateTime(ageIso, language)}
                        className="font-mono text-xs text-ink-faint"
                      >
                        {formatRelativeTime(ageIso, language)}
                      </time>
                    )}
                    <Button asChild variant="secondary" size="sm">
                      <Link to={item.href || '/dashboard'}>
                        {t(`attention.actions.${attentionActionKey(item.kind)}`)}
                        <ChevronRight className="rtl:rotate-180" aria-hidden />
                      </Link>
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {hasMore && (
            <div className="border-t border-line px-4 py-2 sm:px-5">
              <Button variant="ghost" size="sm" onClick={onToggle} aria-expanded={showAll}>
                {showAll
                  ? t('attention.showLess')
                  : t('attention.viewAll', { count: items.length })}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}

function PulseCard({
  pulse,
  language,
  t,
}: {
  pulse: DashboardSummary['pulse'] | undefined
  language: string | undefined
  t: TFunction
}) {
  const metrics: Array<{ key: string; label: string; hint: string; value: string }> = []

  if (typeof pulse?.confirmedToday === 'number') {
    metrics.push({
      key: 'confirmedToday',
      label: t('pulse.confirmedToday'),
      hint: t('pulse.hints.confirmedToday'),
      value: formatCount(pulse.confirmedToday, language),
    })
  }
  if (typeof pulse?.waitingOnCustomer === 'number') {
    metrics.push({
      key: 'waitingOnCustomer',
      label: t('pulse.waitingOnCustomer'),
      hint: t('pulse.hints.waitingOnCustomer'),
      value: formatCount(pulse.waitingOnCustomer, language),
    })
  }
  if (typeof pulse?.escalations === 'number') {
    metrics.push({
      key: 'escalations',
      label: t('pulse.escalations'),
      hint: t('pulse.hints.escalations'),
      value: formatCount(pulse.escalations, language),
    })
  }
  if (typeof pulse?.medianResponseSeconds === 'number') {
    metrics.push({
      key: 'medianResponseSeconds',
      label: t('pulse.medianResponse'),
      hint: t('pulse.hints.medianResponse'),
      value: formatDuration(pulse.medianResponseSeconds, language, t),
    })
  }

  return (
    <Card className="px-4 py-3 sm:px-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <Activity className="size-4 text-brand-600" aria-hidden />
          <h2 className="text-sm font-semibold text-ink">{t('pulse.title')}</h2>
        </div>
        {metrics.length === 0 ? (
          <p className="text-[13px] text-ink-muted">{t('pulse.empty')}</p>
        ) : (
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {metrics.map((metric) => (
              <div key={metric.key} className="flex items-baseline gap-1.5">
                <dt className="flex items-center gap-1 text-[13px] text-ink-muted">
                  {metric.label}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={metric.hint}
                        className="inline-flex rounded-full text-ink-faint transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                      >
                        <Info className="size-3.5" aria-hidden />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{metric.hint}</TooltipContent>
                  </Tooltip>
                </dt>
                <dd className="font-mono text-sm font-semibold tabular-nums text-ink">{metric.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Card>
  )
}

function RecentOrdersCard({
  orders,
  language,
  t,
}: {
  orders: Order[]
  language: string | undefined
  t: TFunction
}) {
  return (
    <Card>
      <CardHeader
        title={t('recentOrders.title')}
        description={t('recentOrders.description')}
        action={
          <Button asChild variant="link" size="sm">
            <Link to="/dashboard/orders">
              {t('recentOrders.viewAll')}
              <ChevronRight className="rtl:rotate-180" aria-hidden />
            </Link>
          </Button>
        }
      />

      {orders.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-muted">{t('recentOrders.empty')}</p>
      ) : (
        <>
          <TableContainer className="hidden md:block">
            <Table>
              <TableCaption className="sr-only">{t('recentOrders.caption')}</TableCaption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('recentOrders.columns.order')}</TableHead>
                  <TableHead>{t('recentOrders.columns.customer')}</TableHead>
                  <TableHead>{t('recentOrders.columns.product')}</TableHead>
                  <TableHead className="text-end">{t('recentOrders.columns.total')}</TableHead>
                  <TableHead>{t('recentOrders.columns.status')}</TableHead>
                  <TableHead className="text-end">{t('recentOrders.columns.age')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell className="font-mono text-[13px]">
                      <Link
                        to={orderHref(order)}
                        className="text-brand-700 underline-offset-4 hover:underline dark:text-brand-300"
                      >
                        {order.platformOrderId}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <span className="block text-sm text-ink">{order.customerName}</span>
                      <span className="block font-mono text-xs text-ink-faint">
                        {formatPhone(order.customerPhone)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="block max-w-56 truncate text-sm text-ink">
                        {order.productName}
                      </span>
                      {order.quantity > 1 && (
                        <span className="block text-xs text-ink-faint">
                          ×{formatCount(order.quantity, language)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {formatCurrency(order.totalAmount, language)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={order.status}
                        label={t(`recentOrders.status.${order.status}`, { defaultValue: order.status })}
                      />
                    </TableCell>
                    <TableCell className="text-end">
                      <time
                        dateTime={order.createdAt}
                        title={formatDateTime(order.createdAt, language)}
                        className="font-mono text-xs text-ink-muted"
                      >
                        {formatRelativeTime(order.createdAt, language)}
                      </time>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          <ul className="divide-y divide-line-light md:hidden">
            {orders.map((order) => (
              <li key={order.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={orderHref(order)}
                    className="font-mono text-[13px] font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300"
                  >
                    {order.platformOrderId}
                  </Link>
                  <StatusBadge
                    status={order.status}
                    label={t(`recentOrders.status.${order.status}`, { defaultValue: order.status })}
                  />
                </div>
                <p className="mt-1 text-sm text-ink">
                  {order.customerName}
                  <span className="ms-2 font-mono text-xs text-ink-faint">
                    {formatPhone(order.customerPhone)}
                  </span>
                </p>
                <p className="mt-0.5 truncate text-[13px] text-ink-muted">{order.productName}</p>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <time
                    dateTime={order.createdAt}
                    title={formatDateTime(order.createdAt, language)}
                    className="font-mono text-xs text-ink-faint"
                  >
                    {formatRelativeTime(order.createdAt, language)}
                  </time>
                  <span className="font-mono text-sm font-medium tabular-nums text-ink">
                    {formatCurrency(order.totalAmount, language)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}

function NewAccountCard({
  whatsappConnected,
  t,
}: {
  whatsappConnected: boolean
  t: TFunction
}) {
  const stepClass =
    'rounded-card border border-line bg-surface p-3 transition-colors hover:border-line-strong hover:bg-surface-sunken/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500'

  return (
    <Card>
      <EmptyState
        icon={<PackageOpen className="size-5" />}
        title={t('newAccount.title')}
        description={t('newAccount.description')}
        className="pb-4"
      />
      <div className="mx-auto grid max-w-2xl gap-3 pb-2 sm:grid-cols-2">
        <Link to="/dashboard/settings?tab=whatsapp" className={stepClass}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium text-ink">
              <Smartphone className="size-4 text-brand-600" aria-hidden />
              {t('newAccount.connectWhatsapp')}
            </span>
            {whatsappConnected ? (
              <Badge variant="success">{t('newAccount.connected')}</Badge>
            ) : (
              <ChevronRight className="size-4 text-ink-faint rtl:rotate-180" aria-hidden />
            )}
          </div>
          <p className="mt-1.5 text-[13px] text-ink-muted">{t('newAccount.connectWhatsappHint')}</p>
        </Link>
        <Link to="/dashboard/catalog" className={stepClass}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium text-ink">
              <Package className="size-4 text-brand-600" aria-hidden />
              {t('newAccount.importCatalog')}
            </span>
            <ChevronRight className="size-4 text-ink-faint rtl:rotate-180" aria-hidden />
          </div>
          <p className="mt-1.5 text-[13px] text-ink-muted">{t('newAccount.importCatalogHint')}</p>
        </Link>
      </div>
    </Card>
  )
}

export function DashboardHome() {
  const { t, i18n } = useTranslation('dashboard')
  const { user } = useAuth()
  const language = i18n.language
  const [showAllAttention, setShowAllAttention] = useState(false)

  const summaryQuery = useQuery({
    queryKey: queryKeys.dashboardSummary(),
    queryFn: () => api.get<DashboardSummary>('/dashboard/summary'),
  })
  const agentConfigQuery = useAgentConfig()
  const whatsappQuery = useWhatsAppStatus()

  const summary = summaryQuery.data
  const noRecentOrders = summaryQuery.isSuccess && summary?.recentOrders.length === 0
  const productsQuery = useProducts({ limit: 1 }, noRecentOrders)
  const isNewAccount =
    noRecentOrders &&
    productsQuery.isSuccess &&
    productsQuery.data.data.length === 0

  const attention = useMemo(() => {
    const items = summary?.attention ?? []
    return [...items].sort((a, b) => {
      const bySeverity = (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3)
      if (bySeverity !== 0) return bySeverity
      return (b.ageSeconds ?? 0) - (a.ageSeconds ?? 0)
    })
  }, [summary])

  const whatsappConnected = whatsappQuery.data?.status === 'connected'
  const agentState =
    whatsappQuery.data && !whatsappConnected
      ? 'disconnected'
      : agentConfigQuery.data?.isActive === false
        ? 'paused'
        : whatsappConnected
          ? 'active'
          : 'unknown'
  const statusLoading = agentConfigQuery.isPending || whatsappQuery.isPending

  const displayName = user?.name?.trim() || user?.email?.split('@')[0]
  const title = displayName ? t('greeting', { name: displayName }) : t('greetingFallback')
  const dateLabel = formatDate(new Date(), language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

  const refreshAll = () => {
    void summaryQuery.refetch()
    void agentConfigQuery.refetch()
    void whatsappQuery.refetch()
  }

  return (
    <Page
      title={title}
      description={dateLabel}
      actions={
        <>
          {statusLoading ? (
            <Skeleton className="h-5 w-32 rounded-full" />
          ) : (
            <StatusBadge status={agentState} label={t(`agentStatus.${agentState}`)} />
          )}
          <IconButton
            aria-label={t('refresh')}
            title={t('refresh')}
            variant="secondary"
            size="icon-sm"
            disabled={summaryQuery.isFetching}
            onClick={refreshAll}
          >
            <RefreshCw className={cn(summaryQuery.isFetching && 'animate-spin')} aria-hidden />
          </IconButton>
        </>
      }
    >
      {summaryQuery.isPending && <OverviewSkeleton label={t('loading')} />}

      {summaryQuery.isError && (
        <Card>
          <div role="alert">
            <ErrorState
              title={t('error.title')}
              description={t('error.description')}
              onRetry={() => void summaryQuery.refetch()}
              retryLabel={t('error.retry')}
            />
          </div>
        </Card>
      )}

      {summaryQuery.isSuccess && summary && isNewAccount && (
        <NewAccountCard whatsappConnected={whatsappConnected} t={t} />
      )}

      {summaryQuery.isSuccess && summary && !isNewAccount && (
        <>
          <AttentionCard
            items={attention}
            showAll={showAllAttention}
            onToggle={() => setShowAllAttention((value) => !value)}
            language={language}
            t={t}
          />
          <PulseCard pulse={summary.pulse} language={language} t={t} />
          <RecentOrdersCard orders={summary.recentOrders} language={language} t={t} />
        </>
      )}
    </Page>
  )
}
