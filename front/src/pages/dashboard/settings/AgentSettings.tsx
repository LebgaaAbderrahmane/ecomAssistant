import { useTranslation } from 'react-i18next'
import { cn } from '../../../lib/cn.js'
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  Label,
  Skeleton,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '../../../components/primitives/index.js'
import { SettingsHeader } from './components/SettingsHeader.js'
import { SettingsSaveBar } from './components/SettingsSaveBar.js'
import { SettingsSection } from './components/SettingsSection.js'
import { DEFAULT_TEMPLATES, TemplateEditor } from './components/TemplateEditor.js'
import { languageOptions, toneOptions, useAgentConfigForm } from './useAgentConfigForm.js'

export function AgentSettings() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const form = useAgentConfigForm()

  if (form.loading) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.agent')} description={t('agent.description')} />
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      </SettingsSection>
    )
  }

  if (form.loadFailed) {
    return (
      <SettingsSection>
        <SettingsHeader title={t('tabs.agent')} description={t('agent.description')} />
        <Card>
          <ErrorState
            title={t('agent.loadError')}
            onRetry={() => void form.load()}
            retryLabel={tc('retry')}
          />
        </Card>
      </SettingsSection>
    )
  }

  return (
    <SettingsSection
      footer={
        <SettingsSaveBar
          dirty={form.dirty}
          invalid={form.hasInvalid}
          invalidMessage={t('agent.fixErrors')}
          message={form.dirty ? t('agent.unsaved') : t('agent.upToDate')}
          saving={form.saving}
          resetLabel={tc('reset')}
          saveLabel={tc('save')}
          onReset={form.handleReset}
          onSave={() => void form.handleSave()}
        />
      }
    >
      <SettingsHeader title={t('tabs.agent')} description={t('agent.description')} />

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-ink">{t('agent.status')}</h3>
          <div className="flex items-center gap-3">
            <Badge variant={form.isActive ? 'success' : 'neutral'}>
              {form.isActive ? t('agent.enabled') : t('agent.disabled')}
            </Badge>
            <Switch
              id="agent-active"
              checked={form.isActive}
              onCheckedChange={form.setIsActive}
              label={<span className="sr-only">{t('agent.status')}</span>}
            />
          </div>
        </div>
        <Input
          label={t('agent.shopName')}
          value={form.shopName}
          onChange={(event) => form.setTypedShopName(event.target.value)}
          maxLength={64}
          error={form.shopNameTooShort ? t('agent.shopNameTooShort') : undefined}
          hint={t('agent.shopNameHint')}
        />
      </Card>

      <Card className="space-y-4">
        <h3 className="text-sm font-semibold text-ink">{t('agent.behavior')}</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>{t('agent.language')}</Label>
            <Tabs value={form.language} onValueChange={form.setLanguage} aria-label={t('agent.language')}>
              <TabsList>
                {languageOptions.map((option) => (
                  <TabsTrigger key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <div className="space-y-2">
            <Label>{t('agent.tone')}</Label>
            <Tabs value={form.tone} onValueChange={form.setTone} aria-label={t('agent.tone')}>
              <TabsList>
                {toneOptions.map((option) => (
                  <TabsTrigger key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </div>
      </Card>

      <TemplateEditor
        templates={form.templates}
        onChange={form.setTemplates}
        onReset={() => form.setTemplates(DEFAULT_TEMPLATES)}
      />

      <Card className="space-y-4">
        <h3 className="text-sm font-semibold text-ink">{t('agent.followUpSettings')}</h3>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-ink">{t('agent.followUpsEnabled')}</span>
          <Switch
            id="agent-followups"
            checked={form.followUpsEnabled}
            onCheckedChange={form.setFollowUpsEnabled}
            label={<span className="sr-only">{t('agent.followUpsEnabled')}</span>}
          />
        </div>
        {form.followUpsEnabled && (
          <div className="space-y-2.5">
            <Label>{t('agent.followUpDelays')}</Label>
            {form.delays.map((delay, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={delay}
                  aria-label={t('agent.delayNumber', { index: index + 1 })}
                  onChange={(event) =>
                    form.setDelays(
                      form.delays.map((item, itemIndex) =>
                        itemIndex === index ? event.target.value : item,
                      ),
                    )
                  }
                  className="h-10 w-24 rounded-input border border-line-strong bg-surface px-3 text-center font-mono text-sm tabular text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25"
                />
                <span className="text-sm text-ink-muted">{t('agent.hours')}</span>
                {form.delays.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      form.setDelays(form.delays.filter((_, itemIndex) => itemIndex !== index))
                    }
                  >
                    {t('agent.removeDelay')}
                  </Button>
                )}
              </div>
            ))}
            {form.delays.length < 5 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => form.setDelays([...form.delays, '24'])}
              >
                {t('agent.addDelay')}
              </Button>
            )}
            <p className={cn('text-xs', form.delaysInvalid ? 'text-danger' : 'text-ink-faint')}>
              {t('agent.delaysHint')}
            </p>
          </div>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 text-sm font-semibold text-ink">{t('agent.escalation')}</h3>
        <Input
          label={t('agent.escalationThreshold')}
          type="number"
          min={1}
          max={10}
          value={form.escalationThreshold}
          onChange={(event) => form.setEscalationThreshold(event.target.value)}
          hint={t('agent.escalationThresholdHint')}
          error={form.thresholdInvalid ? t('agent.invalidThreshold') : undefined}
          className="w-24 text-center font-mono tabular"
          wrapperClassName="max-w-xs"
        />
      </Card>

    </SettingsSection>
  )
}
