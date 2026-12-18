import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api } from '../../../lib/api.js'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges.js'

interface StoreSettingsResponse {
  currency?: string
  defaultOrderStatus?: string
}

export function useStorePreferences(enabled: boolean) {
  const { t } = useTranslation('settings')
  const [status, setStatus] = useState('PENDING')
  const [baseline, setBaseline] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      const res = await api.get<StoreSettingsResponse>('/store-connection/shopify/store-settings')
      const next = res.defaultOrderStatus === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING'
      setStatus(next)
      setBaseline(next)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }
    void load()
  }, [enabled, load])

  const dirty = baseline !== null && status !== baseline
  useUnsavedChanges(dirty, t('store.unsavedWarning'))

  const save = async () => {
    if (!enabled || !dirty || saving) return
    setSaving(true)
    try {
      await api.patch('/store-connection/shopify/store-settings', { defaultOrderStatus: status })
      setBaseline(status)
      toast.success(t('store.saved'))
    } catch {
      toast.error(t('store.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const reset = () => {
    if (baseline !== null) setStatus(baseline)
  }

  return {
    status,
    setStatus,
    loading,
    error,
    retry: load,
    dirty,
    saving,
    save,
    reset,
  }
}
