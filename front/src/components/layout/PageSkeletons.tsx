import { useTranslation } from 'react-i18next'
import { useAuth } from '../../lib/auth.js'
import { formatDate } from '../../lib/format.js'
import { AuthShell } from '../../pages/auth/AuthShell.js'
import {
  Card,
  Skeleton,
} from '../primitives/index.js'
import { Page } from './Page.js'

function LoadingStatus({ label }: { label: string }) {
  return (
    <span className="sr-only" role="status">
      {label}
    </span>
  )
}

function ToolbarSkeleton() {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" aria-hidden>
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
        <Skeleton className="h-10 w-full rounded-input sm:max-w-xs" />
        <Skeleton className="h-10 w-full rounded-input sm:w-48" />
      </div>
      <Skeleton className="h-10 w-28 rounded-btn" />
    </div>
  )
}

function TableRowsSkeleton({
  rows = 5,
  variant = 'customers',
}: {
  rows?: number
  variant?: 'customers' | 'catalog' | 'escalations'
}) {
  return (
    <div className="space-y-3 rounded-card border border-line bg-surface p-4" aria-hidden>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-4">
          {variant === 'catalog' && <Skeleton className="size-10 rounded-card" />}
          {variant !== 'catalog' && <Skeleton className="h-4 w-4" />}
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-5 w-20 rounded-full" />
          {variant === 'escalations' && <Skeleton className="h-4 w-16" />}
        </div>
      ))}
    </div>
  )
}

export function AuthPageSkeleton() {
  const { t } = useTranslation('common')
  return (
    <AuthShell>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={t('loading')} />
        <div className="space-y-2 text-center" aria-hidden>
          <Skeleton className="mx-auto h-7 w-40" />
          <Skeleton className="mx-auto h-4 w-64 max-w-full" />
        </div>
        <div className="space-y-4" aria-hidden>
          <Skeleton className="h-10 w-full rounded-input" />
          <Skeleton className="h-10 w-full rounded-input" />
          <Skeleton className="h-10 w-full rounded-btn" />
        </div>
        <Skeleton className="mx-auto h-4 w-48" aria-hidden />
      </div>
    </AuthShell>
  )
}

export function DashboardHomeSkeleton() {
  const { t, i18n } = useTranslation('dashboard')
  const { user } = useAuth()
  const displayName = user?.name?.trim() || user?.email?.split('@')[0]
  const title = displayName ? t('greeting', { name: displayName }) : t('greetingFallback')
  const dateLabel = formatDate(new Date(), i18n.language, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

  return (
    <Page
      title={title}
      description={dateLabel}
      actions={<Skeleton className="h-5 w-32 rounded-full" />}
    >
      <div aria-busy="true" className="space-y-6">
        <LoadingStatus label={t('loading')} />
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-hidden>
          {[0, 1, 2, 3].map((card) => (
            <Card key={card} className="space-y-3 p-4 sm:p-5">
              <Skeleton className="h-4 w-28" />
              <div className="flex items-end justify-between gap-3">
                <Skeleton className="h-8 w-16" />
                <Skeleton className="size-9 rounded-card" />
              </div>
            </Card>
          ))}
        </div>
        <div
          className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]"
          aria-hidden
        >
          <Card>
            <div className="mb-4 space-y-1.5">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-3 w-64 max-w-full" />
            </div>
            <Skeleton className="h-56 w-full rounded-card" />
          </Card>
          <Card>
            <div className="mb-4 space-y-1.5">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-3 w-48 max-w-full" />
            </div>
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <Skeleton className="size-36 shrink-0 rounded-full" />
              <div className="w-full flex-1 space-y-2.5">
                {[0, 1, 2, 3].map((row) => (
                  <Skeleton key={row} className="h-4 w-full" />
                ))}
              </div>
            </div>
          </Card>
        </div>
        <Card className="p-0" aria-hidden>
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
        <Card aria-hidden>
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
    </Page>
  )
}

export function OrdersPageSkeleton() {
  const { t } = useTranslation('orders')
  const { t: tc } = useTranslation('common')
  return (
    <Page stickyTableHeader title={t('title')} description={t('loading')}>
      <div className="space-y-3" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <ToolbarSkeleton />
        <div className="rounded-card border border-line bg-surface p-3 sm:p-4" aria-hidden>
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
      </div>
    </Page>
  )
}

export function CustomersPageSkeleton() {
  const { t } = useTranslation('customers')
  const { t: tc } = useTranslation('common')
  return (
    <Page stickyTableHeader title={t('title')} description={tc('loading')}>
      <div className="space-y-3" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <ToolbarSkeleton />
        <TableRowsSkeleton variant="customers" />
      </div>
    </Page>
  )
}

export function CatalogPageSkeleton() {
  const { t } = useTranslation('catalog')
  const { t: tc } = useTranslation('common')
  return (
    <Page stickyTableHeader title={t('title')} description={tc('loading')}>
      <div className="space-y-3" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <ToolbarSkeleton />
        <TableRowsSkeleton variant="catalog" />
      </div>
    </Page>
  )
}

export function EscalationsPageSkeleton() {
  const { t } = useTranslation('escalations')
  const { t: tc } = useTranslation('common')
  return (
    <Page stickyTableHeader title={t('title')} description={tc('loading')}>
      <div className="space-y-3" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <ToolbarSkeleton />
        <TableRowsSkeleton variant="escalations" rows={4} />
      </div>
    </Page>
  )
}

export function NotificationsPageSkeleton() {
  const { t } = useTranslation('notifications')
  const { t: tc } = useTranslation('common')
  return (
    <Page title={t('title')} description={t('subtitle')}>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <div className="flex flex-wrap items-center justify-between gap-2" aria-hidden>
          <Skeleton className="h-10 w-48 rounded-btn" />
          <Skeleton className="h-8 w-28 rounded-btn" />
        </div>
        <div className="space-y-3 rounded-card border border-line bg-surface p-4" aria-hidden>
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-start gap-3">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-2/3 max-w-xs" />
                <Skeleton className="h-3 w-full max-w-md" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-5 w-12 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </Page>
  )
}

export function InboxPageSkeleton() {
  const { t } = useTranslation('inbox')
  const { t: tc } = useTranslation('common')
  return (
    <Page title={t('title')} description={t('subtitle')} fill>
      <div
        className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[250px_minmax(0,1fr)_260px] xl:grid-cols-[300px_minmax(0,1fr)_320px]"
        aria-busy="true"
      >
        <LoadingStatus label={tc('loading')} />
        <div
          className="flex min-h-0 min-w-0 flex-col overflow-hidden border-e border-line"
          aria-hidden
        >
          <div className="space-y-3 border-b border-line p-3">
            <Skeleton className="h-10 w-full rounded-input" />
            <Skeleton className="h-9 w-full rounded-btn" />
            <Skeleton className="h-10 w-full rounded-input" />
          </div>
          <div className="space-y-4 p-3">
            {[0, 1, 2, 3, 4].map((item) => (
              <div key={item} className="flex items-start gap-3">
                <Skeleton className="size-9 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-3 w-10" />
                  </div>
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-4 w-16 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="hidden min-h-0 min-w-0 flex-col overflow-hidden lg:flex" aria-hidden>
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div className="space-y-1.5">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-8 w-24 rounded-btn" />
          </div>
          <div className="flex-1 space-y-4 p-4">
            <Skeleton className="h-14 w-2/3 rounded-card" />
            <Skeleton className="ms-auto h-14 w-1/2 rounded-card" />
            <Skeleton className="h-14 w-3/5 rounded-card" />
            <Skeleton className="ms-auto h-14 w-2/5 rounded-card" />
          </div>
          <div className="border-t border-line p-3">
            <Skeleton className="h-20 w-full rounded-card" />
          </div>
        </div>
        <div
          className="hidden min-h-0 min-w-0 flex-col overflow-hidden border-s border-line lg:flex"
          aria-hidden
        >
          <div className="shrink-0 border-b border-line px-4 py-3">
            <Skeleton className="h-5 w-32" />
          </div>
          <div className="space-y-4 p-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-20 w-full rounded-card" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-14 w-full rounded-card" />
          </div>
        </div>
      </div>
    </Page>
  )
}

export function BillingPageSkeleton() {
  const { t } = useTranslation('billing')
  const { t: tc } = useTranslation('common')
  return (
    <Page title={t('title')} description={t('subtitle')}>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <Skeleton className="h-16 w-full" aria-hidden />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" aria-hidden>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden>
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      </div>
    </Page>
  )
}

export function DesignPageSkeleton() {
  const { t } = useTranslation('common')
  return (
    <div className="min-h-dvh bg-canvas text-ink" aria-busy="true">
      <LoadingStatus label={t('loading')} />
      <header className="flex items-center gap-3 border-b border-line px-4 py-3 sm:px-6">
        <Skeleton className="h-6 w-36" />
        <Skeleton className="h-5 w-28" />
        <Skeleton className="ms-auto size-9 rounded-full" />
      </header>
      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6" aria-hidden>
        <Card className="space-y-4">
          <Skeleton className="h-6 w-28" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {Array.from({ length: 12 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-card" />
            ))}
          </div>
        </Card>
        <Card className="space-y-3">
          <Skeleton className="h-6 w-36" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </Card>
      </main>
    </div>
  )
}
