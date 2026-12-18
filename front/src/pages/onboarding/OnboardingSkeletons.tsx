import { useTranslation } from 'react-i18next'
import { Card, Skeleton } from '../../components/primitives/index.js'

export function StoreConnectionSkeleton() {
  const { t } = useTranslation('onboarding')
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only" role="status">
        {t('store.loading')}
      </span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <Card className="space-y-4">
        <Skeleton className="h-11 w-11 rounded-full" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-36" />
      </Card>
    </div>
  )
}

export function WhatsAppSetupSkeleton() {
  const { t } = useTranslation('onboarding')
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only" role="status">
        {t('whatsapp.loading')}
      </span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <Skeleton className="h-10 w-full max-w-xs rounded-btn" />
      <Card className="flex flex-col items-center gap-4 py-10">
        <Skeleton className="size-16 rounded-full" />
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-full max-w-sm" />
        <Skeleton className="h-10 w-40" />
      </Card>
    </div>
  )
}

export function AgentConfigSkeleton() {
  const { t } = useTranslation('onboarding')
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only" role="status">
        {t('agent.loading')}
      </span>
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
    </div>
  )
}

export function ActivationSkeleton() {
  const { t } = useTranslation('onboarding')
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only" role="status">
        {t('activation.loading')}
      </span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <Card className="space-y-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="flex items-center gap-3">
            <Skeleton className="size-9 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-full max-w-sm" />
            </div>
          </div>
        ))}
      </Card>
    </div>
  )
}
