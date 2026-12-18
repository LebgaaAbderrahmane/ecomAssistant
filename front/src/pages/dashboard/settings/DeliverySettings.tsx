import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Truck } from 'lucide-react'
import { DELIVERY_PROVIDERS, type DeliveryProviderKey } from '@ecomassistant/shared'
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Skeleton,
} from '../../../components/primitives/index.js'
import { queryKeys, useDeliveryStatus } from '../../../api/queries.js'
import { SettingsHeader } from './components/SettingsHeader.js'
import { SettingsSection } from './components/SettingsSection.js'
import { DeliveryConnectDialog } from './components/DeliveryConnectDialog.js'
import { DeliveryDisconnectDialog } from './components/DeliveryDisconnectDialog.js'
import { useState } from 'react'

export function DeliverySettings() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const queryClient = useQueryClient()
  const { data, isLoading, isError, refetch } = useDeliveryStatus()
  const [connectFor, setConnectFor] = useState<DeliveryProviderKey | null>(null)
  const [disconnectFor, setDisconnectFor] = useState<DeliveryProviderKey | null>(null)

  const connectedProvider = data?.connected
    ? (data.provider as DeliveryProviderKey | null)
    : null

  const refreshStatus = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.deliveryStatus() })
  }

  if (isLoading) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.delivery')} description={t('delivery.description')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {DELIVERY_PROVIDERS.map((provider) => (
            <Card key={provider.key} className="flex flex-col items-center gap-4 p-5">
              <Skeleton className="h-5 w-20 self-start rounded-full" />
              <Skeleton className="h-14 w-36" />
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-10 w-full" />
            </Card>
          ))}
        </div>
      </SettingsSection>
    )
  }

  if (isError) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.delivery')} description={t('delivery.description')} />
        <Card>
          <ErrorState
            title={t('delivery.loadError')}
            onRetry={() => void refetch()}
            retryLabel={tc('retry')}
          />
        </Card>
      </SettingsSection>
    )
  }

  return (
    <SettingsSection>
      <SettingsHeader title={t('tabs.delivery')} description={t('delivery.description')} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {DELIVERY_PROVIDERS.map((provider) => {
          const isConnected = provider.available && connectedProvider === provider.key
          return (
            <Card key={provider.key} className="flex flex-col items-center gap-4 p-5 text-center">
              <div className="flex w-full items-start">
                <Badge variant={isConnected ? 'success' : 'neutral'}>
                  {isConnected
                    ? t('delivery.connected')
                    : provider.available
                      ? t('delivery.disconnected')
                      : t('delivery.comingSoon')}
                </Badge>
              </div>

              {provider.logo ? (
                <img
                  src={provider.logo}
                  alt={provider.name}
                  className="h-14 w-36 object-contain"
                />
              ) : (
                <div className="flex size-14 items-center justify-center rounded-card bg-surface-sunken text-ink-muted">
                  <Truck className="size-7" aria-hidden />
                </div>
              )}

              <h2 className="text-base font-semibold text-ink">{provider.name}</h2>

              <div className="mt-auto w-full">
                {isConnected ? (
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => setDisconnectFor(provider.key)}
                  >
                    {t('delivery.disconnect')}
                  </Button>
                ) : provider.available ? (
                  <Button className="w-full" onClick={() => setConnectFor(provider.key)}>
                    {t('delivery.connect')}
                  </Button>
                ) : (
                  <Button variant="secondary" className="w-full" disabled>
                    {t('delivery.comingSoon')}
                  </Button>
                )}
              </div>
            </Card>
          )
        })}
      </div>

      <DeliveryConnectDialog
        providerKey={connectFor}
        onClose={() => setConnectFor(null)}
        onConnected={refreshStatus}
      />
      <DeliveryDisconnectDialog
        providerKey={disconnectFor}
        onClose={() => setDisconnectFor(null)}
        onDisconnected={refreshStatus}
      />
    </SettingsSection>
  )
}
