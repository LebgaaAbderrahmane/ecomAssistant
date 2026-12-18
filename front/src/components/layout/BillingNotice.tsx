import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useBillingSummary } from '../../api/queries.js'
import { Banner, Button } from '../primitives/index.js'

export function BillingNotice() {
  const { t } = useTranslation('billing')
  const query = useBillingSummary()
  const subscription = query.data?.subscription
  if (!subscription) return null

  const isPastDue = subscription.status === 'past_due' || subscription.status === 'expired'
  const isTrialEnding =
    subscription.status === 'trialing' &&
    subscription.trialDaysLeft > 0 &&
    subscription.trialDaysLeft <= 3
  if (!isPastDue && !isTrialEnding) return null

  const title = isPastDue
    ? subscription.status === 'expired'
      ? t('notice.expiredTitle')
      : t('notice.pastDueTitle')
    : t('notice.trialEndingTitle')
  const description = isPastDue
    ? subscription.status === 'expired'
      ? t('notice.expiredDescription')
      : t('notice.pastDueDescription')
    : t('notice.trialEndingDescription', { days: subscription.trialDaysLeft })

  return (
    <div className="shrink-0 px-3 pt-3 sm:px-6">
      <Banner
        tone={isPastDue ? 'danger' : 'warning'}
        title={title}
        action={
          <Button asChild variant="secondary" size="sm">
            <Link to="/dashboard/billing">{t('notice.action')}</Link>
          </Button>
        }
      >
        {description}
      </Banner>
    </div>
  )
}
