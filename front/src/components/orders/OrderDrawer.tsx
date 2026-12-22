import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Hash, MessageCircle, Pause, Play, Truck, XCircle } from 'lucide-react'
import { getProviderMeta, type DeliveryProviderKey } from '@ecomassistant/shared'
import { useOrder } from '../../api/queries.js'
import type { Order } from '../../api/types.js'
import {
  formatCurrency,
  formatDateTime,
  formatPhone,
  formatRelativeTime,
} from '../../lib/format.js'
import {
  Badge,
  Banner,
  Button,
  buttonVariants,
  Dialog,
  Divider,
  DrawerContent,
  ErrorState,
  Skeleton,
  StatusBadge,
} from '../primitives/index.js'
import { OrderLinesList } from './OrderLines.js'

function formatWhatsAppUrl(phone: string): string {
  const clean = phone.replace(/[^0-9]/g, '')
  return `https://wa.me/${clean}`
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2 text-sm sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  )
}

interface OrderDrawerProps {
  orderId: string | null
  rowOrder: Order | null
  onClose: () => void
  onConfirm: (order: Order) => void
  onCancel: (order: Order) => void
  onHold: (order: Order, hold: boolean) => void
  onTracking: (order: Order) => void
  onShip: (order: Order) => void
  actionPending: boolean
}

export function OrderDrawer({
  orderId,
  rowOrder,
  onClose,
  onConfirm,
  onCancel,
  onHold,
  onTracking,
  onShip,
  actionPending,
}: OrderDrawerProps) {
  const { t, i18n } = useTranslation('orders')
  const query = useOrder(orderId)
  const order = query.data ?? rowOrder
  const errorStatus = (query.error as { status?: number } | null)?.status
  const showFallbackWarning = query.isError && Boolean(rowOrder) && errorStatus !== 404
  const fatalError = query.isError && !rowOrder

  const title = order
    ? t('drawer.title', { order: order.platformOrderId || order.id })
    : t('drawer.titleLoading')

  const paused = order?.conversation?.takenOverByHuman ?? false
  const canConfirm =
    order?.status === 'PENDING'
  const canCancel =
    order?.status !== 'CANCELLED' &&
    order?.status !== 'SHIPPED' &&
    order?.status !== 'DELIVERED'
  const canShip = order?.status === 'CONFIRMED' && !order.trackingNumber

  const confirmReason = order
    ? canConfirm
      ? actionPending
        ? t('drawer.disabledReasons.busy')
        : null
      : order.status === 'CONFIRMED'
        ? t('drawer.disabledReasons.alreadyConfirmed')
        : order.status === 'CANCELLED'
          ? t('drawer.disabledReasons.alreadyCancelled')
          : t('drawer.disabledReasons.alreadyFulfilled')
    : null

  const cancelReason = order
    ? canCancel
      ? actionPending
        ? t('drawer.disabledReasons.busy')
        : null
      : order.status === 'CANCELLED'
        ? t('drawer.disabledReasons.alreadyCancelled')
        : t('drawer.disabledReasons.alreadyFulfilled')
    : null

  const shipReason = order
    ? canShip
      ? actionPending
        ? t('drawer.disabledReasons.busy')
        : null
      : order.trackingNumber
        ? t('drawer.disabledReasons.hasTracking')
        : t('drawer.disabledReasons.needsConfirmed')
    : null

  const unavailable = order
    ? [
        { label: t('actions.confirm'), reason: confirmReason },
        { label: t('actions.cancel'), reason: cancelReason },
        { label: t('actions.ship'), reason: shipReason },
      ].filter((entry): entry is { label: string; reason: string } => Boolean(entry.reason))
    : []

  const statusLabel = order
    ? t(`status.${order.status}`, { defaultValue: order.status })
    : ''
  const isNoAnswer = Boolean(order?.noAnswerAt) && order?.status === 'PENDING'
  const providerName = order?.deliveryProvider
    ? getProviderMeta(order.deliveryProvider as DeliveryProviderKey)?.name ??
      order.deliveryProvider
    : null

  return (
    <Dialog open={Boolean(orderId)} onOpenChange={(next) => !next && onClose()}>
      <DrawerContent title={title} description={t('drawer.description')}>
        {query.isPending && !order ? (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            {Array.from({ length: 7 }).map((_, index) => (
              <div key={index} className="space-y-1.5">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        ) : fatalError ? (
          <ErrorState
            title={t('drawer.loadError')}
            description={t('error.description')}
            onRetry={() => void query.refetch()}
            retryLabel={t('actions.retry')}
          />
        ) : order ? (
          <div className="space-y-5">
            {showFallbackWarning && (
              <Banner
                tone="warning"
                title={t('drawer.fallbackWarning')}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void query.refetch()}
                  >
                    {t('actions.retry')}
                  </Button>
                }
              />
            )}

            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={order.status.toLowerCase()} label={statusLabel} />
              {isNoAnswer && <Badge variant="warning">{t('table.noAnswer')}</Badge>}
              <StatusBadge
                status={paused ? 'paused' : 'active'}
                label={paused ? t('agent.paused') : t('agent.active')}
              />
            </div>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {t('drawer.items')}
              </h3>
              <div className="rounded-card border border-line px-3">
                <OrderLinesList
                  items={order.items}
                  currency={order.currency}
                  language={i18n.language}
                />
                <dl className="divide-y divide-line-light border-t border-line">
                  <DetailRow label={t('drawer.deliveryCost')}>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(order.deliveryCost, i18n.language, order.currency)}
                    </span>
                  </DetailRow>
                  <DetailRow label={t('drawer.total')}>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatCurrency(order.totalAmount, i18n.language, order.currency)}
                    </span>
                  </DetailRow>
                </dl>
              </div>
            </section>

            <Divider />

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {t('drawer.summary')}
              </h3>
              <dl className="divide-y divide-line-light rounded-card border border-line px-3">
                <DetailRow label={t('agent.label')}>
                  {paused ? t('agent.paused') : t('agent.active')}
                </DetailRow>
                <DetailRow label={t('drawer.createdAt')}>
                  <span title={formatDateTime(order.createdAt, i18n.language)}>
                    {formatDateTime(order.createdAt, i18n.language)}
                  </span>
                  <span className="ms-1.5 text-xs text-ink-faint">
                    ({formatRelativeTime(order.createdAt, i18n.language)})
                  </span>
                </DetailRow>
                <DetailRow label={t('drawer.orderId')}>
                  <span className="font-mono text-xs tabular" dir="ltr">
                    {order.platformOrderId}
                  </span>
                </DetailRow>
                <DetailRow label={t('drawer.internalId')}>
                  <span className="font-mono text-xs tabular" dir="ltr">
                    {order.id}
                  </span>
                </DetailRow>
              </dl>
            </section>

            <Divider />

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {t('drawer.customer')}
              </h3>
              <dl className="divide-y divide-line-light rounded-card border border-line px-3">
                <DetailRow label={t('drawer.customerName')}>{order.customerName}</DetailRow>
                <DetailRow label={t('drawer.phone')}>
                  <span className="font-mono text-[13px] tabular" dir="ltr">
                    {formatPhone(order.customerPhone)}
                  </span>
                </DetailRow>
              </dl>
              <a
                href={formatWhatsAppUrl(order.customerPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className={`${buttonVariants({ variant: 'secondary', size: 'sm' })} w-full`}
              >
                <MessageCircle className="size-4" aria-hidden />
                {t('actions.whatsapp')}
              </a>
            </section>

            <Divider />

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {t('drawer.delivery')}
              </h3>
              <dl className="divide-y divide-line-light rounded-card border border-line px-3">
                <DetailRow label={t('drawer.wilaya')}>{order.wilaya}</DetailRow>
                <DetailRow label={t('drawer.commune')}>{order.commune || '—'}</DetailRow>
                <DetailRow label={t('drawer.address')}>{order.address || '—'}</DetailRow>
              </dl>
            </section>

            <Divider />

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {t('drawer.tracking')}
              </h3>
              {order.trackingNumber ? (
                <dl className="divide-y divide-line-light rounded-card border border-line px-3">
                  <DetailRow label={t('drawer.trackingNumber')}>
                    <span className="font-mono text-[13px] tabular" dir="ltr">
                      {order.trackingNumber}
                    </span>
                  </DetailRow>
                  {providerName && (
                    <DetailRow label={t('drawer.deliveryProvider')}>{providerName}</DetailRow>
                  )}
                </dl>
              ) : (
                <p className="rounded-card border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-muted">
                  {t('drawer.noTracking')}
                </p>
              )}
            </section>

            <Divider />

            <section className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {t('drawer.actions')}
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Button
                  size="md"
                  className="w-full"
                  disabled={!canConfirm || actionPending}
                  title={confirmReason ?? undefined}
                  onClick={() => onConfirm(order)}
                >
                  <Check aria-hidden />
                  {t('actions.confirm')}
                </Button>
                <Button
                  variant="danger"
                  size="md"
                  className="w-full"
                  disabled={!canCancel || actionPending}
                  title={cancelReason ?? undefined}
                  onClick={() => onCancel(order)}
                >
                  <XCircle aria-hidden />
                  {t('actions.cancel')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="w-full"
                  disabled={actionPending}
                  title={actionPending ? t('drawer.disabledReasons.busy') : undefined}
                  onClick={() => onHold(order, !paused)}
                >
                  {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
                  {paused ? t('actions.resumeAgent') : t('actions.pauseAgent')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="w-full"
                  disabled={actionPending}
                  title={actionPending ? t('drawer.disabledReasons.busy') : undefined}
                  onClick={() => onTracking(order)}
                >
                  <Hash aria-hidden />
                  {t('actions.tracking')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="w-full sm:col-span-2"
                  disabled={!canShip || actionPending}
                  title={shipReason ?? undefined}
                  onClick={() => onShip(order)}
                >
                  <Truck aria-hidden />
                  {t('actions.ship')}
                </Button>
              </div>

              {unavailable.length > 0 && (
                <div className="rounded-card border border-line bg-surface-sunken p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                    {t('drawer.unavailable')}
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs text-ink-muted">
                    {unavailable.map((entry) => (
                      <li key={entry.label}>
                        {entry.label}: {entry.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        ) : null}
      </DrawerContent>
    </Dialog>
  )
}
