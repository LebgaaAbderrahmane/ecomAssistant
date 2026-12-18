import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api } from '../../../lib/api.js'
import { useAuth } from '../../../lib/auth.js'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges.js'

interface AgentConfigResponse {
  isActive?: boolean
  defaultLanguage?: string
  tone?: string
  followUpDelays?: number[]
  followUpsEnabled?: boolean
  templates?: Record<string, string>
  escalationThreshold?: number
}

export interface AgentValues {
  shopName: string
  isActive: boolean
  language: string
  tone: string
  followUpsEnabled: boolean
  delays: string[]
  templates: Record<string, string>
  escalationThreshold: string
}

function serialize(values: AgentValues) {
  return JSON.stringify([
    values.shopName,
    values.isActive,
    values.language,
    values.tone,
    values.followUpsEnabled,
    values.delays,
    Object.keys(values.templates)
      .sort()
      .map((key) => [key, values.templates[key]]),
    values.escalationThreshold,
  ])
}

export const languageOptions = [
  { value: 'auto', labelKey: 'agent.autoDetect' },
  { value: 'derdja', labelKey: 'agent.derja' },
  { value: 'french', labelKey: 'agent.french' },
  { value: 'arabic', labelKey: 'agent.arabic' },
] as const

export const toneOptions = [
  { value: 'friendly', labelKey: 'agent.friendly' },
  { value: 'formal', labelKey: 'agent.formal' },
] as const

export function useAgentConfigForm() {
  const { t } = useTranslation('settings')
  const { user, updateShopName } = useAuth()

  const defaultTemplates = useMemo<Record<string, string>>(
    () => ({
      orderConfirmation: t('agent.defaultTemplates.orderConfirmation'),
      cartFollowUp: t('agent.defaultTemplates.cartFollowUp'),
    }),
    [t],
  )

  const [typedShopName, setTypedShopName] = useState<string | null>(null)
  const [isActive, setIsActive] = useState(false)
  const [language, setLanguage] = useState('auto')
  const [tone, setTone] = useState('friendly')
  const [followUpsEnabled, setFollowUpsEnabled] = useState(true)
  const [delays, setDelays] = useState<string[]>(['2', '24', '48'])
  const [templates, setTemplates] = useState<Record<string, string>>(() => ({ ...defaultTemplates }))
  const [escalationThreshold, setEscalationThreshold] = useState('3')
  const [baseline, setBaseline] = useState<AgentValues | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  const shopName = typedShopName ?? user?.shopName ?? ''

  const load = async () => {
    setLoading(true)
    setLoadFailed(false)
    try {
      const cfg = await api.get<AgentConfigResponse>('/agent-config')
      const next: AgentValues = {
        shopName: user?.shopName ?? '',
        isActive: cfg.isActive ?? false,
        language: cfg.defaultLanguage ?? 'auto',
        tone: cfg.tone ?? 'friendly',
        followUpsEnabled: cfg.followUpsEnabled ?? true,
        delays: cfg.followUpDelays?.length ? cfg.followUpDelays.map(String) : ['2', '24', '48'],
        templates: { ...defaultTemplates, ...(cfg.templates ?? {}) },
        escalationThreshold: String(cfg.escalationThreshold ?? 3),
      }
      setIsActive(next.isActive)
      setLanguage(next.language)
      setTone(next.tone)
      setFollowUpsEnabled(next.followUpsEnabled)
      setDelays(next.delays)
      setTemplates(next.templates)
      setEscalationThreshold(next.escalationThreshold)
      setBaseline(next)
    } catch {
      setLoadFailed(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the baseline aligned when the profile finishes loading after the config.
  useEffect(() => {
    if (!baseline || typedShopName !== null) return
    const latest = user?.shopName ?? ''
    if (baseline.shopName !== latest) {
      setBaseline((previous) => (previous ? { ...previous, shopName: latest } : previous))
    }
  }, [user?.shopName, baseline, typedShopName])

  const current: AgentValues = useMemo(
    () => ({
      shopName,
      isActive,
      language,
      tone,
      followUpsEnabled,
      delays,
      templates,
      escalationThreshold,
    }),
    [shopName, isActive, language, tone, followUpsEnabled, delays, templates, escalationThreshold],
  )

  const dirty = Boolean(baseline && serialize(current) !== serialize(baseline))
  useUnsavedChanges(dirty, t('agent.unsavedWarning'))

  const shopNameTooShort = typedShopName !== null && typedShopName.trim().length < 2
  const delaysInvalid =
    followUpsEnabled &&
    delays.some((delay) => !Number.isInteger(Number(delay)) || Number(delay) < 1 || Number(delay) > 168)
  const thresholdValue = Number(escalationThreshold)
  const thresholdInvalid =
    !Number.isInteger(thresholdValue) || thresholdValue < 1 || thresholdValue > 10
  const hasInvalid = shopNameTooShort || delaysInvalid || thresholdInvalid

  const handleSave = async () => {
    if (!baseline || !dirty || hasInvalid) return
    setSaving(true)
    try {
      const trimmedShopName = shopName.trim()
      if (trimmedShopName !== baseline.shopName) {
        await updateShopName(trimmedShopName)
      }
      await api.put('/agent-config', {
        isActive,
        defaultLanguage: language,
        tone,
        ...(followUpsEnabled && { followUpDelays: delays.map((delay) => Number(delay)) }),
        followUpsEnabled,
        templates,
        escalationThreshold: thresholdValue,
      })
      setBaseline({ ...current, shopName: trimmedShopName })
      setTypedShopName(null)
      toast.success(t('agent.saved'))
    } catch {
      toast.error(t('agent.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const handleReset = () => {
    if (!baseline) return
    setTypedShopName(null)
    setIsActive(baseline.isActive)
    setLanguage(baseline.language)
    setTone(baseline.tone)
    setFollowUpsEnabled(baseline.followUpsEnabled)
    setDelays(baseline.delays)
    setTemplates(baseline.templates)
    setEscalationThreshold(baseline.escalationThreshold)
  }

  return {
    shopName,
    setTypedShopName,
    isActive,
    setIsActive,
    language,
    setLanguage,
    tone,
    setTone,
    followUpsEnabled,
    setFollowUpsEnabled,
    delays,
    setDelays,
    templates,
    defaultTemplates,
    setTemplates,
    escalationThreshold,
    setEscalationThreshold,
    loading,
    loadFailed,
    saving,
    dirty,
    hasInvalid,
    shopNameTooShort,
    delaysInvalid,
    thresholdInvalid,
    load,
    handleSave,
    handleReset,
  }
}
