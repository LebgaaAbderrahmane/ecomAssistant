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
import { useNotifications } from '../../../lib/notifications.js'
import { queryKeys, useWhatsAppStatus } from '../../../api/queries.js'
import { SettingsHeader } from './components/SettingsHeader.js'
import { SettingsSection } from './components/SettingsSection.js'
import { WhatsAppSessionCard } from './components/WhatsAppSessionCard.js'
import { WhatsAppSessionDetailsCard } from './components/WhatsAppSessionDetailsCard.js'
import { WhatsAppQrCard } from './components/WhatsAppQrCard.js'
import { useWhatsAppSettingsFlow } from './useWhatsAppSettingsFlow.js'

export function WhatsAppSettings() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const { suppressDisconnectModal } = useNotifications()
  const queryClient = useQueryClient()
  const { data, isLoading, isError, refetch } = useWhatsAppStatus()
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleConnected = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
  }, [queryClient])

  const refreshStatus = useCallback(() => {
    void refetch()
  }, [refetch])

  const flow = useWhatsAppSettingsFlow({ onConnected: handleConnected, refreshStatus })

  const connected = data?.status === 'connected' || data?.status === 'ready'
  const hasSession = Boolean(data?.hasSession)
  const phoneNumber = data?.phoneNumber ?? null

  const handleDisconnect = async () => {
    setDisconnecting(true)
    suppressDisconnectModal()
    try {
      await api.post('/whatsapp/session/disconnect', {})
      setDisconnectOpen(false)
      await queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
      toast.success(t('whatsapp.sessionDeactivated'))
    } catch {
      toast.error(t('whatsapp.disconnectionError'))
    } finally {
      setDisconnecting(false)
    }
  }

  const handleDeleteSession = async () => {
    setDeleting(true)
    suppressDisconnectModal()
    try {
      await api.delete('/whatsapp/session')
      setDeleteOpen(false)
      await queryClient.invalidateQueries({ queryKey: queryKeys.whatsappStatus() })
      toast.success(t('whatsapp.sessionDeleted'))
    } catch {
      toast.error(t('whatsapp.disconnectionError'))
    } finally {
      setDeleting(false)
    }
  }

  if (isLoading) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.whatsapp')} description={t('whatsapp.description')} />
        <Card className="space-y-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-10 w-36" />
        </Card>
      </SettingsSection>
    )
  }

  if (isError) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.whatsapp')} description={t('whatsapp.description')} />
        <Card>
          <ErrorState
            title={t('whatsapp.loadError')}
            onRetry={() => void refetch()}
            retryLabel={tc('retry')}
          />
        </Card>
      </SettingsSection>
    )
  }

  const retryAction = (
    <Button variant="secondary" size="sm" onClick={flow.retry}>
      {tc('retry')}
    </Button>
  )

  return (
    <SettingsSection>
      <SettingsHeader title={t('tabs.whatsapp')} description={t('whatsapp.description')} />

      {flow.stage === 'error' && (
        <Banner tone="danger" title={t('whatsapp.connectionError')} action={retryAction}>
          {t(flow.errorKey ?? 'whatsapp.connectionError')}
        </Banner>
      )}
      {flow.stage === 'timeout' && (
        <Banner tone="warning" title={t('whatsapp.timeoutTitle')} action={retryAction}>
          {t('whatsapp.timeoutDesc')}
        </Banner>
      )}

      {flow.stage === 'qr' && flow.qrBase64 ? (
        <WhatsAppQrCard
          qrBase64={flow.qrBase64}
          qrSeconds={flow.qrSeconds}
          refreshing={flow.refreshing}
          onRefresh={() => void flow.refreshQr()}
          onCancel={flow.reset}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <WhatsAppSessionCard
            connected={connected}
            hasSession={hasSession}
            phoneNumber={phoneNumber}
            stage={flow.stage}
            onDisconnect={() => setDisconnectOpen(true)}
            onDelete={() => setDeleteOpen(true)}
            onReconnect={() => void flow.reconnect()}
            onStartQr={() => void flow.openQr()}
          />
          <WhatsAppSessionDetailsCard connected={connected} phoneNumber={phoneNumber} />
        </div>
      )}

      <Dialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
        <DialogContent
          title={t('whatsapp.disconnectTitle')}
          description={t('whatsapp.disconnectDesc')}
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
              {t('whatsapp.disconnectBtn')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent
          title={t('whatsapp.deleteSessionTitle')}
          description={t('whatsapp.deleteSessionDesc')}
        >
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setDeleteOpen(false)}
              disabled={deleting}
            >
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleDeleteSession()}
              loading={deleting}
            >
              {t('whatsapp.deleteSession')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}
