import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getProviderMeta, type DeliveryProviderKey } from '@ecomassistant/shared'
import { Banner, Button, Dialog, DialogContent, Input } from '../../../../components/primitives/index.js'
import { api } from '../../../../lib/api.js'

export function DeliveryConnectDialog({
  providerKey,
  onClose,
  onConnected,
}: {
  providerKey: DeliveryProviderKey | null
  onClose: () => void
  onConnected: () => void | Promise<void>
}) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const meta = providerKey ? getProviderMeta(providerKey) : undefined
  const [apiId, setApiId] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [touched, setTouched] = useState({ apiId: false, apiToken: false })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!providerKey) return
    setApiId('')
    setApiToken('')
    setTouched({ apiId: false, apiToken: false })
    setError(null)
    setSaving(false)
  }, [providerKey])

  if (!meta || !providerKey) return null

  const idRequired = meta.credentialField !== 'apiToken'
  const idMissing = idRequired && !apiId.trim()
  const tokenMissing = !apiToken.trim()
  const canSubmit = !idMissing && !tokenMissing && !saving

  const handleConnect = async () => {
    setTouched({ apiId: idRequired, apiToken: true })
    if (!canSubmit) return
    setError(null)
    setSaving(true)
    try {
      await api.post('/delivery/connect', { provider: providerKey, apiId, apiToken })
      await onConnected()
      toast.success(t('delivery.saved'))
      onClose()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('delivery.saveError'))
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
        title={t('delivery.modalTitle', { provider: meta.name })}
        description={t('delivery.testHint')}
      >
        <div className="space-y-4">
          {error && (
            <Banner tone="danger" title={t('delivery.connectError')}>
              {error}
            </Banner>
          )}
          {idRequired && (
            <Input
              label={t('delivery.apiId')}
              placeholder={t('delivery.apiIdPlaceholder')}
              value={apiId}
              onChange={(event) => setApiId(event.target.value)}
              onBlur={() => setTouched((prev) => ({ ...prev, apiId: true }))}
              error={touched.apiId && idMissing ? t('delivery.fieldRequired') : undefined}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
            />
          )}
          <Input
            label={t('delivery.apiToken')}
            type="password"
            placeholder={t('delivery.apiTokenPlaceholder')}
            value={apiToken}
            onChange={(event) => setApiToken(event.target.value)}
            onBlur={() => setTouched((prev) => ({ ...prev, apiToken: true }))}
            error={touched.apiToken && tokenMissing ? t('delivery.fieldRequired') : undefined}
            autoComplete="new-password"
            dir="ltr"
          />
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              {tc('cancel')}
            </Button>
            <Button onClick={() => void handleConnect()} loading={saving} disabled={!canSubmit}>
              {saving ? t('delivery.testing') : t('delivery.connect')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
