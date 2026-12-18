import { useTranslation } from 'react-i18next'
import { DELIVERY_PROVIDERS } from '@ecomassistant/shared'
import { Card, Skeleton } from '../../../components/primitives/index.js'
import { SettingsHeader } from './components/SettingsHeader.js'
import { SettingsSection } from './components/SettingsSection.js'

function LoadingStatus({ label }: { label: string }) {
  return (
    <span className="sr-only" role="status">
      {label}
    </span>
  )
}

export function AgentSettingsSkeleton() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  return (
    <SettingsSection>
      <div className="space-y-4" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <SettingsHeader title={t('tabs.agent')} description={t('agent.description')} />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    </SettingsSection>
  )
}

export function StoreSettingsSkeleton() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  return (
    <SettingsSection>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <SettingsHeader title={t('tabs.store')} description={t('store.description')} />
        <Card className="space-y-4">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-72 max-w-full" />
          <Skeleton className="h-10 w-40" />
        </Card>
      </div>
    </SettingsSection>
  )
}

export function WhatsAppSettingsSkeleton() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  return (
    <SettingsSection>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <SettingsHeader title={t('tabs.whatsapp')} description={t('whatsapp.description')} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="space-y-4">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-10 w-56" />
            <Skeleton className="h-10 w-36" />
          </Card>
          <Card className="space-y-4">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-40" />
          </Card>
        </div>
      </div>
    </SettingsSection>
  )
}

export function WilayaSettingsSkeleton() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  return (
    <SettingsSection>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <SettingsHeader title={t('tabs.wilaya')} description={t('wilaya.description')} />
        <Card className="space-y-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4">
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 flex-1 max-w-xs" />
              <Skeleton className="h-9 w-28" />
            </div>
          ))}
        </Card>
      </div>
    </SettingsSection>
  )
}

export function DeliverySettingsSkeleton() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  return (
    <SettingsSection>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <SettingsHeader title={t('tabs.delivery')} description={t('delivery.description')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {DELIVERY_PROVIDERS.map((provider) => (
            <Card key={provider.key} className="flex flex-col items-center gap-4 p-5">
              <Skeleton className="h-5 w-20 self-start rounded-full" />
              <Skeleton className="h-14 w-36" />
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-10 w-full" />
            </Card>
          ))}
        </div>
      </div>
    </SettingsSection>
  )
}

export function AccountSettingsSkeleton() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  return (
    <SettingsSection>
      <div className="space-y-5" aria-busy="true">
        <LoadingStatus label={tc('loading')} />
        <SettingsHeader title={t('tabs.account')} description={t('account.description')} />
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1].map((card) => (
            <Card key={card} className="space-y-4">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-9 w-32" />
            </Card>
          ))}
        </div>
        <Card className="space-y-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-9 w-40" />
        </Card>
      </div>
    </SettingsSection>
  )
}
