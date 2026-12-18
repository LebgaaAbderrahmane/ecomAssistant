import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  Banner,
  Button,
  Card,
  ErrorState,
  Skeleton,
  buttonVariants,
} from '../../components/primitives/index.js'
import { api } from '../../lib/api.js'
import { formatNumber } from '../../lib/format.js'
import { queryKeys, useOnboardingStatus } from '../../api/queries.js'

export function Activation() {
  const navigate = useNavigate()
  const { t, i18n } = useTranslation('onboarding')
  const queryClient = useQueryClient()
  const statusQuery = useOnboardingStatus()

  const [activating, setActivating] = useState(false)
  const [activateError, setActivateError] = useState(false)

  const handleActivate = async () => {
    setActivating(true)
    setActivateError(false)
    try {
      await api.post('/agent-config/activate', {})
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agentConfig() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboardingStatus() }),
      ])
      navigate('/dashboard')
    } catch {
      setActivateError(true)
    } finally {
      setActivating(false)
    }
  }

  if (statusQuery.isPending) {
    return (
      <div className="space-y-6">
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
        <span className="sr-only" role="status">
          {t('activation.loading')}
        </span>
      </div>
    )
  }

  if (statusQuery.isError) {
    return (
      <ErrorState
        title={t('activation.loadError')}
        description={t('activation.loadErrorDescription')}
        onRetry={() => void statusQuery.refetch()}
        retryLabel={t('activation.retry')}
      />
    )
  }

  const { steps: state } = statusQuery.data
  const productsLabel = formatNumber(state.catalog.productsCount, i18n.language)

  const steps = [
    {
      key: 'store',
      done: state.store.done,
      title: t('activation.storeTitle'),
      description: state.store.done
        ? t('activation.storeDoneDetail')
        : t('activation.storeMissingDetail'),
      href: '/onboarding/store',
      fix: t('activation.fixStore'),
    },
    {
      key: 'whatsapp',
      done: state.whatsapp.done,
      title: t('activation.whatsappTitle'),
      description: state.whatsapp.done
        ? t('activation.whatsappDoneDetail')
        : t('activation.whatsappMissingDetail'),
      href: '/onboarding/whatsapp',
      fix: t('activation.fixWhatsapp'),
    },
    {
      key: 'catalog',
      done: state.catalog.done,
      title: t('activation.catalogTitle'),
      description: state.catalog.done
        ? t('activation.catalogDoneDetail', { products: productsLabel })
        : t('activation.catalogMissingDetail'),
      href: '/onboarding/store',
      fix: t('activation.fixCatalog'),
    },
    {
      key: 'agent',
      done: state.agent.done,
      title: t('activation.agentTitle'),
      description: state.agent.done
        ? t('activation.agentDoneDetail')
        : t('activation.agentMissingDetail'),
      href: '/onboarding/agent',
      fix: t('activation.fixAgent'),
    },
  ]
  const allDone = steps.every((step) => step.done)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t('activation.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('activation.description')}</p>
      </div>

      <Card>
        <ul className="divide-y divide-line">
          {steps.map((step) => (
            <li
              key={step.key}
              className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0 sm:flex-nowrap sm:items-center"
            >
              <span
                className={
                  step.done
                    ? 'flex size-9 shrink-0 items-center justify-center rounded-full bg-success-soft text-success'
                    : 'flex size-9 shrink-0 items-center justify-center rounded-full bg-signal-soft text-signal'
                }
              >
                {step.done ? (
                  <CheckCircle2 className="size-5" aria-hidden />
                ) : (
                  <AlertCircle className="size-5" aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{step.title}</p>
                <p className="mt-0.5 text-[13px] text-ink-muted">{step.description}</p>
              </div>
              <div className="ms-auto shrink-0">
                {step.done ? (
                  <Badge variant="success">{t('activation.done')}</Badge>
                ) : (
                  <Link
                    to={step.href}
                    className={buttonVariants({ variant: 'soft', size: 'sm' })}
                  >
                    {step.fix}
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      {allDone ? (
        <Banner tone="success" title={t('activation.readyHint')} />
      ) : (
        <Banner tone="warning" title={t('activation.incompleteHint')} />
      )}

      {activateError && (
        <Banner
          tone="danger"
          title={t('activation.activateError')}
          action={
            <Button
              variant="secondary"
              size="sm"
              loading={activating}
              onClick={() => void handleActivate()}
            >
              {t('activation.retry')}
            </Button>
          }
        />
      )}

      <div className="flex flex-col items-center gap-2 text-center">
        <Button size="lg" loading={activating} onClick={() => void handleActivate()}>
          {activating ? t('activation.activating') : t('activation.activateButton')}
        </Button>
        <p className="max-w-md text-xs text-ink-faint">{t('activation.hint')}</p>
      </div>
    </div>
  )
}
