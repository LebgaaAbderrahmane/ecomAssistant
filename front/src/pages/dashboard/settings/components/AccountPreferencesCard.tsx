import { useTranslation } from 'react-i18next'
import { useTheme } from '../../../../lib/theme.js'
import { Card, Label, Tabs, TabsList, TabsTrigger } from '../../../../components/primitives/index.js'

const languageOptions = [
  { value: 'fr', labelKey: 'account.languageFr' },
  { value: 'en', labelKey: 'account.languageEn' },
  { value: 'ar', labelKey: 'account.languageAr' },
] as const

const themeOptions = [
  { value: 'light', labelKey: 'account.themeLight' },
  { value: 'dark', labelKey: 'account.themeDark' },
  { value: 'system', labelKey: 'account.themeSystem' },
] as const

export function AccountPreferencesCard() {
  const { t, i18n } = useTranslation('settings')
  const { theme, setTheme } = useTheme()
  const baseLanguage = (i18n.language || 'fr').split('-')[0]
  const currentLanguage = languageOptions.some((option) => option.value === baseLanguage)
    ? baseLanguage
    : 'fr'

  return (
    <Card className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-ink">{t('account.preferencesTitle')}</h2>
        <p className="mt-0.5 text-[13px] text-ink-muted">{t('account.preferencesHint')}</p>
      </div>

      <div className="space-y-2">
        <Label>{t('account.language')}</Label>
        <Tabs
          value={currentLanguage}
          onValueChange={(value) => void i18n.changeLanguage(value)}
          aria-label={t('account.language')}
        >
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
        <Label>{t('account.theme')}</Label>
        <Tabs
          value={theme}
          onValueChange={(value) => setTheme(value as 'light' | 'dark' | 'system')}
          aria-label={t('account.theme')}
        >
          <TabsList>
            {themeOptions.map((option) => (
              <TabsTrigger key={option.value} value={option.value}>
                {t(option.labelKey)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
    </Card>
  )
}
