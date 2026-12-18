import { useTranslation } from 'react-i18next'
import {
  Card,
  ErrorState,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '../../../../components/primitives/index.js'

export function StorePreferencesCard({
  value,
  onChange,
  loading,
  error,
  onRetry,
}: {
  value: string
  onChange: (value: string) => void
  loading: boolean
  error: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')

  return (
    <Card className="space-y-4">
      <h2 className="text-sm font-semibold text-ink">{t('store.preferences')}</h2>
      {loading ? (
        <div className="max-w-sm space-y-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-3 w-48" />
        </div>
      ) : error ? (
        <ErrorState
          title={t('store.preferencesLoadError')}
          onRetry={onRetry}
          retryLabel={tc('retry')}
        />
      ) : (
        <Field
          label={t('store.defaultOrderStatus')}
          hint={t('store.preferencesHint')}
          className="max-w-sm"
        >
          {({ inputId }) => (
            <Select value={value} onValueChange={onChange}>
              <SelectTrigger id={inputId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PENDING">{t('store.statusPending')}</SelectItem>
                <SelectItem value="CONFIRMED">{t('store.statusConfirmed')}</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
      )}
    </Card>
  )
}
