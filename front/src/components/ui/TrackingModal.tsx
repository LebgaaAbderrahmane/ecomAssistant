import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DELIVERY_PROVIDERS } from '@ecomassistant/shared'
import {
  Button,
  Dialog,
  DialogContent,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../primitives/index.js'

interface TrackingModalProps {
  open: boolean
  orderCount?: number
  onClose: () => void
  onConfirm: (trackingNumber: string, deliveryProvider: string) => void
  loading?: boolean
}

export function TrackingModal({
  open,
  orderCount = 1,
  onClose,
  onConfirm,
  loading = false,
}: TrackingModalProps) {
  const { t } = useTranslation('orders')
  const [trackingNumber, setTrackingNumber] = useState('')
  const [deliveryProvider, setDeliveryProvider] = useState('yalidine')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setTrackingNumber('')
      setDeliveryProvider('yalidine')
      setError(null)
    }
  }, [open])

  const handleClose = () => {
    if (!loading) onClose()
  }

  const handleConfirm = () => {
    const trimmed = trackingNumber.trim()
    if (!trimmed) {
      setError(t('trackingModal.numberRequired'))
      return
    }
    onConfirm(trimmed, deliveryProvider)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        title={t('trackingModal.title')}
        description={t('trackingModal.description', { count: orderCount })}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            handleConfirm()
          }}
        >
          <div className="space-y-1.5">
            <span className="block text-[13px] font-medium text-ink">
              {t('trackingModal.provider')}
            </span>
            <Select value={deliveryProvider} onValueChange={setDeliveryProvider}>
              <SelectTrigger aria-label={t('trackingModal.provider')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DELIVERY_PROVIDERS.map((provider) => (
                  <SelectItem key={provider.key} value={provider.key}>
                    {provider.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Input
            label={t('trackingModal.number')}
            value={trackingNumber}
            onChange={(event) => {
              setTrackingNumber(event.target.value)
              if (error) setError(null)
            }}
            placeholder={t('trackingModal.numberPlaceholder')}
            error={error ?? undefined}
            autoComplete="off"
            dir="ltr"
            required
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={loading}>
              {t('trackingModal.cancel')}
            </Button>
            <Button type="submit" size="sm" loading={loading}>
              {t('trackingModal.confirm')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
