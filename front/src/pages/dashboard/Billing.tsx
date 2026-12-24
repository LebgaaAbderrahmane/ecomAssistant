import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, CreditCard, Sparkles, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import {
  useBillingSummary,
  useCancelBillingSubscription,
  useCreateBillingCheckout,
  useReactivateBillingSubscription,
} from '../../api/queries.js'
import type { BillingSummary } from '../../api/types.js'
import { formatCurrency, formatDate, formatNumber } from '../../lib/format.js'
import { redirectTo } from '../../lib/navigation.js'
import { Page } from '../../components/layout/Page.js'
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Skeleton,
} from '../../components/primitives/index.js'

function StatusBanner({ summary }: { summary: BillingSummary }) {
  const { t, i18n } = useTranslation('billing')
  const language = i18n.language
  const { subscription } = summary
  const date = subscription.currentPeriodEnd ?? subscription.trialEndsAt

  if (subscription.status === 'trialing') {
    return (
      <Banner tone={subscription.trialDaysLeft <= 3 ? 'warning' : 'info'} title={t('status.trialTitle')}>
        {t('status.trialDescription', {
          days: subscription.trialDaysLeft,
          date: formatDate(subscription.trialEndsAt, language),
        })}
      </Banner>
    )
  }
  if (subscription.status === 'active') {
    if (subscription.cancelAtPeriodEnd) {
      return (
        <Banner tone="warning" title={t('status.cancelingTitle')}>
          {t('status.cancelingDescription', {
            plan: subscription.planName ?? '—',
            date: formatDate(date, language),
          })}
        </Banner>
      )
    }
    return (
      <Banner tone="success" title={t('status.activeTitle')}>
        {t('status.activeDescription', {
          plan: subscription.planName ?? '—',
          date: formatDate(date, language),
        })}
      </Banner>
    )
  }
  if (subscription.status === 'past_due') {
    return (
      <Banner tone="danger" title={t('status.pastDueTitle')}>
        {t('status.pastDueDescription')}
      </Banner>
    )
  }
  if (subscription.status === 'canceled') {
    return (
      <Banner tone="warning" title={t('status.canceledTitle')}>
        {t('status.canceledDescription')}
      </Banner>
    )
  }
  return (
    <Banner tone="warning" title={t('status.expiredTitle')}>
      {t('status.expiredDescription')}
    </Banner>
  )
}

function BillingSkeleton() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-16 w-full" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    </div>
  )
}

export function Billing() {
  const { t, i18n } = useTranslation('billing')
  const language = i18n.language
  const [searchParams] = useSearchParams()
  const checkoutResult = searchParams.get('checkout')
  const summaryQuery = useBillingSummary()
  const checkoutMutation = useCreateBillingCheckout()
  const cancelMutation = useCancelBillingSubscription()
  const reactivateMutation = useReactivateBillingSubscription()
  const [busyPlan, setBusyPlan] = useState<string | null>(null)
  const [checkoutError, setCheckoutError] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)

  useEffect(() => {
    if (checkoutResult) void summaryQuery.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutResult])

  const handleChoosePlan = async (planKey: string) => {
    setBusyPlan(planKey)
    setCheckoutError(false)
    try {
      const result = await checkoutMutation.mutateAsync(planKey)
      redirectTo(result.checkoutUrl)
    } catch {
      setCheckoutError(true)
      toast.error(t('plans.checkoutError'))
    } finally {
      setBusyPlan(null)
    }
  }

  const handleCancel = async () => {
    try {
      await cancelMutation.mutateAsync()
      setCancelOpen(false)
      toast.success(t('lifecycle.cancelSuccess'))
    } catch {
      toast.error(t('lifecycle.actionError'))
    }
  }

  const handleReactivate = async () => {
    try {
      await reactivateMutation.mutateAsync()
      toast.success(t('lifecycle.reactivateSuccess'))
    } catch {
      toast.error(t('lifecycle.actionError'))
    }
  }

  const summary = summaryQuery.data
  const subscription = summary?.subscription

  return (
    <Page title={t('title')} description={t('subtitle')}>
      <div className="space-y-5">
        {checkoutResult === 'success' && (
          <Banner tone="success" title={t('notices.checkoutSuccessTitle')}>
            {t('notices.checkoutSuccessDescription')}
          </Banner>
        )}
        {checkoutResult === 'failed' && (
          <Banner tone="danger" title={t('notices.checkoutFailedTitle')}>
            {t('notices.checkoutFailedDescription')}
          </Banner>
        )}
        {checkoutError && (
          <Banner tone="danger" title={t('plans.checkoutError')} />
        )}

        {summaryQuery.isPending ? (
          <BillingSkeleton />
        ) : summaryQuery.isError ? (
          <Card>
            <ErrorState
              title={t('loadError')}
              onRetry={() => void summaryQuery.refetch()}
              retryLabel={t('retry', { ns: 'common' })}
            />
          </Card>
        ) : summary && subscription ? (
          <>
            <StatusBanner summary={summary} />
            {subscription.pendingPlanKey && (
              <Banner tone="info" title={t('pendingTitle')}>
                {t('pendingDescription', {
                  plan:
                    summary.plans.find((plan) => plan.key === subscription.pendingPlanKey)?.name ??
                    subscription.pendingPlanKey,
                })}
              </Banner>
            )}

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <Card className="space-y-4">
                <h2 className="text-base font-semibold text-ink">{t('usage.title')}</h2>
                <p className="text-xs text-ink-muted">
                  {t('usage.period', {
                    start: formatDate(summary.usage.periodStart, language),
                    end: formatDate(summary.usage.periodEnd, language),
                  })}
                </p>
                <dl className="grid grid-cols-3 gap-3">
                  {[
                    ['orders', summary.usage.orders],
                    ['conversations', summary.usage.conversations],
                    ['messages', summary.usage.messages],
                  ].map(([key, value]) => {
                    const limits = summary.usage.limits
                    const limit =
                      key === 'orders'
                        ? limits?.ordersPerMonth
                        : key === 'conversations'
                          ? limits?.conversationsPerMonth
                          : undefined
                    return (
                      <div key={String(key)} className="rounded-card border border-line p-3">
                        <dt className="text-xs text-ink-muted">{t(`usage.${key}`)}</dt>
                        <dd className="mt-1 font-mono text-xl font-semibold tabular text-ink">
                          {formatNumber(Number(value), language)}
                        </dd>
                        {limit !== undefined && (
                          <p className="mt-1 text-[11px] text-ink-muted">
                            {limit === null
                              ? t('usage.unlimited')
                              : t('usage.limit', { limit: formatNumber(limit, language) })}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </dl>
              </Card>
              <Card className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="size-4 text-brand-600" aria-hidden />
                    <h2 className="text-base font-semibold text-ink">{t('payment.title')}</h2>
                  </div>
                  <p className="text-[13px] text-ink-muted">{t('payment.description')}</p>
                </div>
                {subscription.status === 'active' && (
                  <div className="space-y-2 border-t border-line pt-4">
                    {subscription.cancelAtPeriodEnd ? (
                      <>
                        <p className="text-[13px] text-ink-muted">
                          {t('lifecycle.cancelingNote', {
                            date: formatDate(
                              subscription.currentPeriodEnd ?? new Date(),
                              language,
                            ),
                          })}
                        </p>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={reactivateMutation.isPending}
                          onClick={() => void handleReactivate()}
                        >
                          {t('lifecycle.reactivate')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCancelOpen(true)}
                      >
                        {t('lifecycle.cancel')}
                      </Button>
                    )}
                  </div>
                )}
              </Card>
            </div>

            <section className="space-y-3">
              <div>
                <h2 className="text-base font-semibold text-ink">{t('plans.title')}</h2>
                <p className="mt-0.5 text-[13px] text-ink-muted">{t('plans.description')}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {summary.plans.map((plan) => {
                  const isCurrent =
                    subscription.status === 'active' && subscription.planKey === plan.key
                  const limitLines = [
                    plan.limits.ordersPerMonth === null
                      ? t('plans.unlimitedOrders')
                      : t('plans.ordersPerMonth', {
                          count: formatNumber(plan.limits.ordersPerMonth, language),
                        }),
                    plan.limits.conversationsPerMonth === null
                      ? t('plans.unlimitedConversations')
                      : t('plans.conversationsPerMonth', {
                          count: formatNumber(plan.limits.conversationsPerMonth, language),
                        }),
                  ]
                  return (
                    <Card
                      key={plan.key}
                      className={
                        plan.recommended
                          ? 'relative flex flex-col gap-4 border-brand-600 bg-brand-soft/20 shadow-sm ring-1 ring-brand-600/25'
                          : 'flex flex-col gap-4'
                      }
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        {plan.recommended && (
                          <Badge variant="primary">
                            <Sparkles className="size-3" aria-hidden />
                            {t('plans.recommended')}
                          </Badge>
                        )}
                        {isCurrent && (
                          <Badge variant="success">
                            <Check className="size-3" aria-hidden />
                            {t('plans.current')}
                          </Badge>
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <CreditCard className="size-4 text-ink-muted" aria-hidden />
                          <h3 className="text-lg font-semibold text-ink">{plan.name}</h3>
                        </div>
                        <p className="mt-1 min-h-8 text-[13px] text-ink-muted">
                          {t(`plans.taglines.${plan.key}`, { defaultValue: '' })}
                        </p>
                      </div>
                      <p className="font-mono text-3xl font-semibold tabular text-ink">
                        {formatCurrency(plan.amount, language)}{' '}
                        <span className="font-sans text-xs font-normal text-ink-muted">
                          {t('plans.perMonth')}
                        </span>
                      </p>
                      <ul className="space-y-2 text-[13px] text-ink-muted">
                        {[...limitLines, ...plan.features.map((feature) => t(`plans.features.${feature}`, { defaultValue: feature }))].map(
                          (line) => (
                            <li key={line} className="flex items-start gap-2">
                              <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
                              <span>{line}</span>
                            </li>
                          ),
                        )}
                      </ul>
                      <div className="mt-auto pt-2">
                        <Button
                          className="w-full"
                          variant={isCurrent ? 'secondary' : plan.recommended ? 'primary' : 'secondary'}
                          disabled={busyPlan !== null}
                          loading={busyPlan === plan.key}
                          onClick={() => void handleChoosePlan(plan.key)}
                        >
                          {isCurrent ? t('plans.renew') : t('plans.choose')}
                        </Button>
                        {isCurrent && subscription.currentPeriodEnd && (
                          <p className="mt-2 text-center text-xs text-ink-muted">
                            {t('plans.renewNote', { date: formatDate(subscription.currentPeriodEnd, language) })}
                          </p>
                        )}
                      </div>
                    </Card>
                  )
                })}
              </div>
            </section>

            <Card className="space-y-4">
              <h2 className="text-base font-semibold text-ink">{t('invoices.title')}</h2>
              {summary.invoices.length === 0 ? (
                <EmptyState
                  icon={<CreditCard className="size-5" />}
                  title={t('invoices.empty')}
                  description={t('invoices.emptyDescription')}
                />
              ) : (
                <ul className="divide-y divide-line-light">
                  {summary.invoices.map((invoice) => (
                    <li
                      key={invoice.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-medium text-ink">{invoice.number}</p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {invoice.planName} · {formatDate(invoice.issuedAt, language)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-sm font-medium tabular text-ink">
                          {formatCurrency(invoice.amount, language)}
                        </span>
                        <Badge variant={invoice.status === 'paid' ? 'success' : 'warning'}>
                          {invoice.status === 'paid'
                            ? t('invoices.statusPaid')
                            : invoice.status === 'failed'
                              ? t('invoices.statusFailed')
                              : t('invoices.statusPending')}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
              <DialogContent
                title={t('lifecycle.cancelTitle')}
                description={t('lifecycle.cancelDescription', {
                  plan: subscription.planName ?? '—',
                  date: formatDate(
                    subscription.currentPeriodEnd ?? new Date(),
                    language,
                  ),
                })}
              >
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => setCancelOpen(false)}
                    disabled={cancelMutation.isPending}
                  >
                    {t('lifecycle.keep')}
                  </Button>
                  <Button
                    variant="danger"
                    loading={cancelMutation.isPending}
                    onClick={() => void handleCancel()}
                  >
                    {t('lifecycle.cancelConfirm')}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </>
        ) : null}
      </div>
    </Page>
  )
}
