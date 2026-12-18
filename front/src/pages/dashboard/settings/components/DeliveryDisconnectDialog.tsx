import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getProviderMeta, type DeliveryProviderKey } from '@ecomassistant/shared'
import { Banner, Button, Dialog, DialogContent } from '../../../../components/primitives/index.js'
import { api } from '../../../../lib/api.js'

export function DeliveryDisconnectDialog({
  providerKey,
  onClose,
  onDisconnected,
}: {
  providerKey: DeliveryProviderKey | null
  onClose: () => void
  onDisconnected: () => void | Promise<void>
}) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const meta = providerKey ? getProviderMeta(providerKey) : undefined
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!providerKey) return
    setSaving(false)
    setError(null)
  }, [providerKey])

  if (!meta || !providerKey) return null

  const handleDisconnect = async () => {
    setSaving(true)
    setError(null)
    try {
      await api.post('/delivery/disconnect', {})
      await onDisconnected()
      toast.success(t('delivery.disconnectedToast'))
      onClose()
    } catch {
      setError(t('delivery.disconnectError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={Boolean(providerKey)}
      onOpenChange={(open) => {
        if (!open && !saving) onClose()
      }}
    >
      <DialogContent
        title={t('delivery.disconnectTitle', { provider: meta.name })}
        description={t('delivery.disconnectDesc', { provider: meta.name })}
      >
        <div className="space-y-4">
          {error && <Banner tone="danger" title={error} />}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              {tc('cancel')}
            </Button>
            <Button variant="danger" onClick={() => void handleDisconnect()} loading={saving}>
              {t('delivery.disconnect')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
