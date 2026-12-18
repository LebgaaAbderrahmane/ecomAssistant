import { useTranslation } from 'react-i18next';
import { Page } from '../../components/layout/Page.js';

export function Billing() {
  const { t } = useTranslation('billing');
  return (
    <Page title={t('title')} description={t('subtitle')}>
      <div className="rounded-card border border-line bg-surface p-4 sm:p-5">
        <p className="text-sm text-ink-muted">{t('section')}</p>
      </div>
    </Page>
  )
}
