import { useTranslation } from 'react-i18next'
import { SettingsHeader } from './components/SettingsHeader.js'
import { SettingsSection } from './components/SettingsSection.js'
import { AccountProfileCard } from './components/AccountProfileCard.js'
import { AccountPreferencesCard } from './components/AccountPreferencesCard.js'
import { AccountSecurityCard } from './components/AccountSecurityCard.js'

export function AccountSettings() {
  const { t } = useTranslation('settings')

  return (
    <SettingsSection>
      <SettingsHeader title={t('tabs.account')} description={t('account.description')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <AccountProfileCard />
        <AccountPreferencesCard />
      </div>
      <AccountSecurityCard />
    </SettingsSection>
  )
}
