import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  Banner,
  Button,
  Card,
  ErrorState,
  FieldRow,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
} from '../../components/primitives/index.js'
import { useAuth } from '../../lib/auth.js'
import { useAgentConfig, useSaveAgentConfig } from '../../api/queries.js'
import { getAgentPreview } from './agentPreview.js'

const LANGUAGES = [
  { value: 'auto', labelKey: 'agent.autoDetect' },
  { value: 'derdja', labelKey: 'agent.derdja' },
  { value: 'french', labelKey: 'agent.french' },
  { value: 'arabic', labelKey: 'agent.arabic' },
] as const
const TONES = ['friendly', 'formal'] as const

export function AgentConfig() {
  const navigate = useNavigate()
  const { t, i18n } = useTranslation('onboarding')
  const { user, updateShopName } = useAuth()
  const { data: config, isLoading, isError, refetch } = useAgentConfig()
  const saveConfig = useSaveAgentConfig()

  const [initialized, setInitialized] = useState(false)
  const [typedShopName, setTypedShopName] = useState<string | null>(null)
  const [isActive, setIsActive] = useState(false)
  const [language, setLanguage] = useState('auto')
  const [tone, setTone] = useState('friendly')
  const [followUpsEnabled, setFollowUpsEnabled] = useState(true)
  const [delays, setDelays] = useState<string[]>(['2', '24', '48'])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)

  useEffect(() => {
    if (initialized || isLoading || isError) return
    if (config) {
      if (config.isActive !== undefined) setIsActive(config.isActive)
      if (config.defaultLanguage) setLanguage(config.defaultLanguage)
      if (config.tone) setTone(config.tone)
      if (config.followUpsEnabled !== undefined) setFollowUpsEnabled(config.followUpsEnabled)
      if (config.followUpDelays?.length) setDelays(config.followUpDelays.map(String))
    }
    setInitialized(true)
  }, [config, initialized, isError, isLoading])

  const shopName = typedShopName ?? user?.shopName ?? ''
  const trimmedShopName = shopName.trim()
  const shopNameTooShort = typedShopName !== null && trimmedShopName.length < 2
  const shopNameError = shopNameTooShort ? t('agent.shopNameTooShort') : undefined

  const delaysInvalid =
    followUpsEnabled &&
    delays.some((value) => {
      const parsed = Number(value)
      return !Number.isInteger(parsed) || parsed < 1 || parsed > 168
    })

  const updateDelay = (index: number, value: string) => {
    setDelays((prev) => prev.map((item, itemIndex) => (itemIndex === index ? value : item)))
  }

  const addDelay = () => {
    setDelays((prev) => (prev.length >= 5 ? prev : [...prev, '24']))
  }

  const removeDelay = (index: number) => {
    setDelays((prev) => (prev.length <= 1 ? prev : prev.filter((_, itemIndex) => itemIndex !== index)))
  }

  const handleSave = async () => {
    if (shopNameTooShort || delaysInvalid) return
    setSaveError(false)
    setSaving(true)
    try {
      if (typedShopName !== null && trimmedShopName !== (user?.shopName ?? '')) {
        await updateShopName(trimmedShopName)
      }
      await saveConfig.mutateAsync({
        isActive,
        defaultLanguage: language,
        tone,
        followUpsEnabled,
        // Stored wait times may be invalid while the switch is off; omit them then.
        ...(followUpsEnabled ? { followUpDelays: delays.map((value) => Number(value)) } : {}),
      })
      navigate('/onboarding/activate')
    } catch {
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  if (isLoading || (!isError && !initialized)) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
        <Card className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
        </Card>
        <Card className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Card>
        <span className="sr-only" role="status">
          {t('agent.loading')}
        </span>
      </div>
    )
  }

  if (isError) {
    return (
      <ErrorState
        title={t('agent.loadError')}
        description={t('agent.loadErrorDescription')}
        onRetry={() => void refetch()}
        retryLabel={t('agent.retry')}
      />
    )
  }

  const previewShopName = trimmedShopName || t('agent.previewShopFallback')
  const preview = getAgentPreview({
    language,
    tone,
    uiLanguage: i18n.language,
    shopName: previewShopName,
  })
  const languageOption = LANGUAGES.find((option) => option.value === language) ?? LANGUAGES[0]
  const previewLanguageLabel = t(
    preview.language === 'french'
      ? 'agent.french'
      : preview.language === 'arabic'
        ? 'agent.arabic'
        : 'agent.derdja',
  )

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t('agent.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('agent.description')}</p>
      </div>

      <Card className="space-y-5">
        <Input
          label={t('agent.shopName')}
          hint={t('agent.shopNameHint')}
          value={shopName}
          onChange={(event) => {
            setTypedShopName(event.target.value)
            setSaveError(false)
          }}
          error={shopNameError}
          maxLength={64}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <div>
            <p className="text-sm font-medium text-ink">{t('agent.status')}</p>
            <p className="mt-0.5 text-[13px] text-ink-muted">{t('agent.statusHint')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Switch
              id="onboarding-agent-active"
              checked={isActive}
              onCheckedChange={(checked) => {
                setIsActive(checked)
                setSaveError(false)
              }}
              label={t('agent.enableAgent')}
            />
            <Badge variant={isActive ? 'success' : 'neutral'}>
              {isActive ? t('agent.active') : t('agent.inactive')}
            </Badge>
          </div>
        </div>
      </Card>

      <Card className="space-y-5">
        <div className="space-y-1.5">
          <Label id="onboarding-agent-language">{t('agent.defaultLanguage')}</Label>
          <Select
            value={language}
            onValueChange={(value) => {
              setLanguage(value)
              setSaveError(false)
            }}
          >
            <SelectTrigger aria-label={t('agent.defaultLanguage')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label id="onboarding-agent-tone">{t('agent.agentTone')}</Label>
          <div
            className="inline-flex flex-wrap gap-2"
            role="group"
            aria-labelledby="onboarding-agent-tone"
          >
            {TONES.map((value) => {
              const selected = tone === value
              return (
                <Button
                  key={value}
                  type="button"
                  variant={selected ? 'soft' : 'secondary'}
                  aria-pressed={selected}
                  onClick={() => {
                    setTone(value)
                    setSaveError(false)
                  }}
                  className={selected ? 'ring-1 ring-brand-600' : undefined}
                >
                  {t(`agent.${value}`)}
                </Button>
              )
            })}
          </div>
        </div>

        <div className="space-y-4 border-t border-line pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink">{t('agent.followUpsTitle')}</p>
              <p className="mt-0.5 text-[13px] text-ink-muted">{t('agent.delaysHint')}</p>
            </div>
            <Switch
              id="onboarding-agent-followups"
              checked={followUpsEnabled}
              onCheckedChange={(checked) => {
                setFollowUpsEnabled(checked)
                setSaveError(false)
              }}
              label={t('agent.followUpsEnabled')}
            />
          </div>

          {followUpsEnabled && (
            <div className="space-y-3">
              <FieldRow className="sm:grid-cols-3">
                {delays.map((value, index) => (
                  <div key={index} className="space-y-1">
                    <Input
                      label={t('agent.followUpN', { index: index + 1 })}
                      type="number"
                      min={1}
                      max={168}
                      value={value}
                      onChange={(event) => updateDelay(index, event.target.value)}
                      className="tabular"
                    />
                    {delays.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeDelay(index)}
                        aria-label={t('agent.removeFollowUpN', { index: index + 1 })}
                        className="text-xs font-medium text-danger underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                      >
                        {t('agent.removeFollowUp')}
                      </button>
                    )}
                  </div>
                ))}
              </FieldRow>
              {delaysInvalid && (
                <p className="text-xs text-danger" role="alert">
                  {t('agent.delaysInvalid')}
                </p>
              )}
              {delays.length < 5 && (
                <Button variant="secondary" size="sm" onClick={addDelay}>
                  <Plus aria-hidden />
                  {t('agent.addFollowUp')}
                </Button>
              )}
            </div>
          )}
        </div>
      </Card>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-ink">{t('agent.previewTitle')}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{t(languageOption.labelKey)}</Badge>
            <Badge variant="outline">{t(`agent.${tone}`)}</Badge>
          </div>
        </div>
        {language === 'auto' && (
          <p className="text-xs text-ink-muted">
            {t('agent.previewAutoHint', { language: previewLanguageLabel })}
          </p>
        )}
        <div className="space-y-3" aria-live="polite" dir={preview.language === 'arabic' ? 'rtl' : 'ltr'}>
          <div className="space-y-1">
            <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">
              {t('agent.previewCustomerLabel')}
            </p>
            <div className="flex justify-end">
              <p className="max-w-[85%] rounded-card bg-surface-sunken px-3 py-2 text-sm text-ink">
                {preview.customer}
              </p>
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">
              {t('agent.previewAgentLabel')}
            </p>
            <div className="flex justify-start">
              <p className="max-w-[85%] rounded-card bg-brand-soft px-3 py-2 text-sm text-brand-700 dark:text-brand-300">
                {preview.reply}
              </p>
            </div>
          </div>
        </div>
      </Card>

      {saveError && <Banner tone="danger" title={t('agent.saveError')} />}

      <div className="flex justify-end">
        <Button onClick={() => void handleSave()} loading={saving} disabled={delaysInvalid || shopNameTooShort}>
          {saving ? t('agent.saving') : t('agent.save')}
        </Button>
      </div>
    </div>
  )
}
