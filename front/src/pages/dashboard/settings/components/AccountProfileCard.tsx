import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../../lib/auth.js'
import { Card } from '../../../../components/primitives/index.js'

export function AccountProfileCard() {
  const { user } = useAuth()
  const { t } = useTranslation('settings')
  const displayName = user?.name || user?.shopName || t('account.merchant')
  const initial = displayName.charAt(0).toUpperCase() || 'M'

  const rows = [
    { label: t('account.name'), value: displayName },
    { label: t('account.email'), value: user?.email || '—' },
    { label: t('account.store'), value: user?.shopName || '—' },
  ]

  return (
    <Card className="space-y-5">
      <div className="flex items-center gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xl font-semibold text-white">
          {initial}
        </div>
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-ink">{displayName}</h2>
          <p className="truncate text-sm text-ink-muted" dir="ltr">
            {user?.email}
          </p>
        </div>
      </div>

      <dl className="divide-y divide-line rounded-card border border-line px-3">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-[13px] text-ink-muted">{row.label}</dt>
            <dd className="min-w-0 truncate text-sm font-medium text-ink">{row.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
