import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Truck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getProviderMeta, type DeliveryProviderKey } from '@ecomassistant/shared'
import { useDeliveryProviders, useShipOrder } from '../../api/queries.js'
import {
  Banner,
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Input,
  Spinner,
} from '../primitives/index.js'

interface ProviderShipModalProps {
  open: boolean
  onClose: () => void
  orderIds: string[]
  orderLabels?: Record<string, string>
  onComplete: () => void
}

export function ProviderShipModal({
  open,
  onClose,
  orderIds,
  orderLabels,
  onComplete,
}: ProviderShipModalProps) {
  const { t } = useTranslation('orders')
  const providersQuery = useDeliveryProviders(open)
  const shipOrder = useShipOrder()

  const [selectedProvider, setSelectedProvider] = useState<string | null>(null)
  const [weight, setWeight] = useState('0.5')
  const [busy, setBusy] = useState(false)
  const [failedIds, setFailedIds] = useState<string[]>([])

  useEffect(() => {
    if (open) {
      setSelectedProvider(null)
      setWeight('0.5')
      setBusy(false)
      setFailedIds([])
    }
  }, [open])

  const weightValue = Number(weight)
  const weightInvalid = !weight || Number.isNaN(weightValue) || weightValue <= 0

  const handleClose = () => {
    if (!busy) onClose()
  }

  const shipOrders = async (ids: string[]) => {
    if (!selectedProvider || weightInvalid || ids.length === 0) return
    const provider = selectedProvider
    const parsedWeight = weightValue
    setBusy(true)

    const succeeded: string[] = []
    const failed: string[] = []
    for (const id of ids) {
      try {
        await shipOrder.mutateAsync({ orderId: id, provider, weight: parsedWeight })
        succeeded.push(id)
      } catch {
        failed.push(id)
      }
    }

    setBusy(false)
    const remaining = failedIds.filter((id) => !ids.includes(id))
    setFailedIds([...remaining, ...failed])

    if (succeeded.length > 0) {
      onComplete()
      toast.success(t('toast.shipSuccess', { count: succeeded.length }))
    }
    if (failed.length > 0) {
      toast.error(t('toast.shipPartial', { success: succeeded.length, failed: failed.length }), {
        description: t('shipModal.failedDescription'),
      })
    }
    if (remaining.length === 0 && failed.length === 0) {
      onClose()
    }
  }

  const providers = providersQuery.data ?? []
  const connectedProviders = providers.filter((provider) => provider.connected && provider.available)
  const hasFailures = failedIds.length > 0

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        title={t('shipModal.title', { count: orderIds.length })}
        description={t('shipModal.description')}
      >
        {providersQuery.isPending ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : providersQuery.isError ? (
          <ErrorState
            title={t('shipModal.providersError')}
            onRetry={() => void providersQuery.refetch()}
            retryLabel={t('actions.retry')}
          />
        ) : providers.length === 0 ? (
          <EmptyState title={t('shipModal.providersEmpty')} />
        ) : (
          <div className="space-y-4">
            {connectedProviders.length === 0 && !hasFailures && (
              <Banner
                tone="warning"
                title={t('shipModal.noConnected')}
                action={
                  <Link
                    to="/dashboard/settings/delivery"
                    onClick={onClose}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {t('shipModal.goToDelivery')}
                  </Link>
                }
              />
            )}

            {!hasFailures && (
              <>
                <div className="space-y-2">
                  <p className="text-[13px] font-medium text-ink">{t('shipModal.selectProvider')}</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {providers.map((provider) => {
                      const meta = getProviderMeta(provider.key as DeliveryProviderKey)
                      const active = provider.connected && provider.available
                      const selected = selectedProvider === provider.key

                      return (
                        <button
                          key={provider.key}
                          type="button"
                          aria-pressed={selected}
                          disabled={!active || busy}
                          onClick={() => active && setSelectedProvider(provider.key)}
                          className={`flex items-center gap-3 rounded-card border p-3 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                            selected
                              ? 'border-brand-600 bg-brand-soft ring-2 ring-brand-600'
                              : active
                                ? 'border-line bg-surface hover:border-brand-600 hover:bg-surface-sunken'
                                : 'border-line-light bg-surface'
                          }`}
                        >
                          {meta?.logo ? (
                            <img
                              src={meta.logo}
                              alt=""
                              className="h-10 w-24 shrink-0 object-contain"
                              aria-hidden
                            />
                          ) : (
                            <span className="flex size-10 shrink-0 items-center justify-center rounded-btn bg-surface-sunken text-ink-faint">
                              <Truck className="size-5" aria-hidden />
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-ink">
                              {meta?.name ?? provider.key}
                            </span>
                            {!active && (
                              <span className="block text-xs text-ink-faint">
                                {provider.available
                                  ? t('shipModal.notConnected')
                                  : t('shipModal.notAvailable')}
                              </span>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {selectedProvider && (
                  <Input
                    type="number"
                    step="0.1"
                    min="0.1"
                    label={t('shipModal.weight')}
                    hint={t('shipModal.weightHint')}
                    error={weightInvalid ? t('shipModal.weightInvalid') : undefined}
                    value={weight}
                    onChange={(event) => setWeight(event.target.value)}
                    className="max-w-40"
                  />
                )}

                {!selectedProvider && connectedProviders.length > 0 && (
                  <p className="text-xs text-ink-faint">{t('shipModal.noSelection')}</p>
                )}
              </>
            )}

            {hasFailures && (
              <div className="space-y-3 rounded-card border border-danger/20 bg-danger-soft p-3 text-danger">
                <div>
                  <p className="text-sm font-medium">
                    {t('shipModal.failedTitle', { count: failedIds.length })}
                  </p>
                  <p className="mt-0.5 text-[13px]">{t('shipModal.failedDescription')}</p>
                </div>
                <ul className="space-y-2">
                  {failedIds.map((id) => (
                    <li key={id} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-mono text-xs tabular" dir="ltr">
                        {orderLabels?.[id] ?? id}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busy}
                        disabled={busy}
                        onClick={() => void shipOrders([id])}
                      >
                        {t('shipModal.retry')}
                      </Button>
                    </li>
                  ))}
                </ul>
                {failedIds.length > 1 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy}
                    disabled={busy}
                    onClick={() => void shipOrders(failedIds)}
                  >
                    {t('shipModal.retryAll')}
                  </Button>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={handleClose} disabled={busy}>
                {hasFailures ? t('shipModal.close') : t('shipModal.cancel')}
              </Button>
              {!hasFailures && (
                <Button
                  size="sm"
                  loading={busy}
                  disabled={!selectedProvider || weightInvalid}
                  onClick={() => void shipOrders(orderIds)}
                >
                  {t('shipModal.confirm')}
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
