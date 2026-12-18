import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Banner,
  Button,
  Card,
  Dialog,
  DialogContent,
  ErrorState,
  Skeleton,
} from '../../../components/primitives/index.js'
import { api } from '../../../lib/api.js'
import { queryKeys, useStoreStatus } from '../../../api/queries.js'
import { SettingsHeader } from './components/SettingsHeader.js'
import { SettingsSaveBar } from './components/SettingsSaveBar.js'
import { SettingsSection } from './components/SettingsSection.js'
import { StoreConnectionCard } from './components/StoreConnectionCard.js'
import { ConnectStoreCard } from './components/ConnectStoreCard.js'
import { StoreInfoCard } from './components/StoreInfoCard.js'
import { StoreWebhookCard } from './components/StoreWebhookCard.js'
import { StorePreferencesCard } from './components/StorePreferencesCard.js'
import { useStoreConnect } from './useStoreConnect.js'
import { useStorePreferences } from './useStorePreferences.js'

export function StoreSettings() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const queryClient = useQueryClient()
  const { data: store, isLoading, isError, refetch } = useStoreStatus()
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)

  const connected = Boolean(store?.connected)

  const handleConnected = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.storeStatus() })
  }, [queryClient])

  const shopifyConnect = useStoreConnect(handleConnected)
  const preferences = useStorePreferences(connected)

  const handleDisconnect = async () => {
    setDisconnecting(true)
    try {
      await api.post('/store-connection/shopify/disconnect', {})
      setDisconnectOpen(false)
      queryClient.removeQueries({ queryKey: ['store-connection', 'shop-info'] })
      queryClient.removeQueries({ queryKey: ['store-connection', 'webhooks'] })
      await queryClient.invalidateQueries({ queryKey: queryKeys.storeStatus() })
      toast.success(t('store.disconnectedToast'))
    } catch {
      toast.error(t('store.disconnectionError'))
    } finally {
      setDisconnecting(false)
    }
  }

  if (isLoading) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.store')} description={t('store.description')} />
        <Card className="space-y-4">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-10 w-40" />
        </Card>
      </SettingsSection>
    )
  }

  if (isError) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.store')} description={t('store.description')} />
        <Card>
          <ErrorState
            title={t('store.loadError')}
            onRetry={() => void refetch()}
            retryLabel={tc('retry')}
          />
        </Card>
      </SettingsSection>
    )
  }

  const showSaveBar = connected && !preferences.loading && !preferences.error

  return (
    <SettingsSection
      footer={
        showSaveBar ? (
          <SettingsSaveBar
            dirty={preferences.dirty}
            message={preferences.dirty ? t('store.unsaved') : t('store.upToDate')}
            saving={preferences.saving}
            resetLabel={tc('reset')}
            saveLabel={tc('save')}
            onReset={preferences.reset}
            onSave={() => void preferences.save()}
          />
        ) : undefined
      }
    >
      <SettingsHeader title={t('tabs.store')} description={t('store.description')} />

      {connected && store ? (
        <>
          {shopifyConnect.errorKey && (
            <Banner tone="danger" title={t('store.connectionError')}>
              {t(shopifyConnect.errorKey)}
            </Banner>
          )}
          <StoreConnectionCard
            store={store}
            reconnecting={shopifyConnect.connecting}
            onReconnect={() => shopifyConnect.connect(store.storeUrl ?? '')}
            onDisconnect={() => setDisconnectOpen(true)}
          />
          <StoreInfoCard />
          <StoreWebhookCard />
          <StorePreferencesCard
            value={preferences.status}
            onChange={preferences.setStatus}
            loading={preferences.loading}
            error={preferences.error}
            onRetry={() => void preferences.retry()}
          />
        </>
      ) : (
        <ConnectStoreCard
          connecting={shopifyConnect.connecting}
          errorKey={shopifyConnect.errorKey}
          onConnect={shopifyConnect.connect}
          onClearError={shopifyConnect.clearError}
        />
      )}

      <Dialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
        <DialogContent
          title={t('store.disconnectTitle')}
          description={t('store.disconnectDesc')}
        >
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setDisconnectOpen(false)}
              disabled={disconnecting}
            >
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleDisconnect()}
              loading={disconnecting}
            >
              {t('store.disconnect')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}
