import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { ConversationDetail } from '../../../../api/types.js'
import { escalationReasonLabel } from '../../../../lib/escalationReason.js'
import {
  formatCurrency,
  formatDateTime,
  formatPhone,
} from '../../../../lib/format.js'
import {
  Badge,
  Banner,
  Button,
  Skeleton,
  StatusBadge,
} from '../../../../components/primitives/index.js'
import {
  OrderLinesList,
  OrderLinesSummary,
} from '../../../../components/orders/OrderLines.js'

export function ConversationContext({
  detail,
  loading,
}: {
  detail: ConversationDetail | undefined
  loading: boolean
}) {
  const { t, i18n } = useTranslation('inbox')
  const { t: te } = useTranslation('escalations')
  const { t: to } = useTranslation('orders')
  const language = i18n.language

  if (loading && !detail) {
    return (
      <div className="space-y-5 p-4">
        <div className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-32" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    )
  }
  if (!detail) {
    return <p className="p-4 text-sm text-ink-muted">{t('thread.placeholderDescription')}</p>
  }

  const { customer, context } = detail
  const location = [customer.wilaya, customer.commune].filter(Boolean).join(' · ')
  const orderStatusLabel = (status: string) => to(`status.${status}`, { defaultValue: status })

  return (
    <div className="space-y-5 p-4">
      {context.escalatedAt && (
        <Banner tone="warning" title={t('thread.escalatedBanner')}>
          <p>{context.escalationReason ? escalationReasonLabel(te, context.escalationReason) : t('context.escalationFallback')}</p>
          <p className="mt-1 text-[11px] opacity-80">
            {formatDateTime(context.escalatedAt, language)}
          </p>
        </Banner>
      )}

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          {t('context.customer')}
        </h3>
        <p className="text-sm font-medium text-ink">
          {customer.name || customer.phone || t('list.unknownCustomer')}
        </p>
        <p className="font-mono text-xs text-ink-muted tabular" dir="ltr">
          {formatPhone(customer.phone)}
        </p>
        {customer.blocked && <Badge variant="danger">{t('context.blocked')}</Badge>}
        <dl className="space-y-1.5 pt-1 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">{t('context.location')}</dt>
            <dd className="text-end text-ink">{location || '—'}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">{t('context.language')}</dt>
            <dd className="text-end text-ink">{customer.language || '—'}</dd>
          </div>
        </dl>
      </section>

      <section className="space-y-2 border-t border-line pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          {t('context.currentOrder')}
        </h3>
        {context.currentOrder ? (
          <div className="space-y-2 rounded-card border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-medium text-ink">
                #{context.currentOrder.platformOrderId}
              </span>
              <StatusBadge
                status={context.currentOrder.status.toLowerCase()}
                label={orderStatusLabel(context.currentOrder.status)}
              />
            </div>
            <OrderLinesList
              items={context.currentOrder.items}
              currency={context.currentOrder.currency}
              language={language}
              compact
            />
            <dl className="space-y-1 border-t border-line pt-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">{to('drawer.deliveryCost')}</dt>
                <dd className="font-mono tabular-nums text-ink">
                  {formatCurrency(
                    context.currentOrder.deliveryCost,
                    language,
                    context.currentOrder.currency,
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="font-medium text-ink">{to('drawer.total')}</dt>
                <dd className="font-mono font-semibold tabular-nums text-ink">
                  {formatCurrency(
                    context.currentOrder.totalAmount,
                    language,
                    context.currentOrder.currency,
                  )}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-ink-muted">
              {[context.currentOrder.wilaya, context.currentOrder.commune]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {context.currentOrder.address && (
              <p className="text-xs text-ink-muted">{context.currentOrder.address}</p>
            )}
            <Button asChild variant="secondary" size="sm" className="w-full">
              <Link to={`/dashboard/orders?order=${context.currentOrder.id}`}>
                {t('context.viewOrder')}
              </Link>
            </Button>
          </div>
        ) : (
          <p className="text-xs text-ink-muted">{t('context.noCurrentOrder')}</p>
        )}
      </section>

      <section className="space-y-2 border-t border-line pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          {t('context.recentOrders')}
        </h3>
        {context.recentOrders.length === 0 ? (
          <p className="text-xs text-ink-muted">{t('context.noOrders')}</p>
        ) : (
          <ul className="space-y-1.5">
            {context.recentOrders.map((order) => (
              <li key={order.id}>
                <Link
                  to={`/dashboard/orders?order=${order.id}`}
                  className="flex items-center justify-between gap-2 rounded-btn px-1.5 py-1.5 text-xs transition-colors hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span className="min-w-0 flex-1">
                    <OrderLinesSummary
                      items={order.items}
                      language={language}
                      className="font-medium text-ink"
                    />
                    <span className="font-mono text-[11px] text-ink-faint">
                      #{order.platformOrderId}
                    </span>
                  </span>
                  <span className="shrink-0 text-end">
                    <StatusBadge
                      status={order.status.toLowerCase()}
                      label={orderStatusLabel(order.status)}
                    />
                    <span className="mt-1 block font-mono text-[11px] tabular text-ink-muted">
                      {formatCurrency(order.totalAmount, language, order.currency)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2 border-t border-line pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          {t('context.products')}
        </h3>
        {context.productsDiscussed.length === 0 && !context.currentProduct ? (
          <p className="text-xs text-ink-muted">{t('context.noProducts')}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {context.currentProduct && (
              <Badge variant="primary">{context.currentProduct.name}</Badge>
            )}
            {context.productsDiscussed
              .filter((product) => product !== context.currentProduct?.name)
              .map((product) => (
                <Badge key={product} variant="outline">
                  {product}
                </Badge>
              ))}
          </div>
        )}
      </section>
    </div>
  )
}
