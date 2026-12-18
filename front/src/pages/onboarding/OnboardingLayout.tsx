import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn.js'
import { useOnboardingStatus } from '../../api/queries.js'
import { Card, ErrorState, Skeleton } from '../../components/primitives/index.js'

const STEPS = [
  { path: '/onboarding/store', key: 'store' },
  { path: '/onboarding/whatsapp', key: 'whatsapp' },
  { path: '/onboarding/agent', key: 'agent' },
  { path: '/onboarding/activate', key: 'activation' },
] as const

export function OnboardingLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useTranslation('onboarding')
  const statusQuery = useOnboardingStatus()
  const foundStep = STEPS.findIndex((step) => location.pathname.startsWith(step.path))
  const currentStep = foundStep === -1 ? 0 : foundStep
  const progressLabel = t('layout.progress', { current: currentStep + 1, total: STEPS.length })

  const completed = statusQuery.data
    ? {
        store: statusQuery.data.steps.store.done,
        whatsapp: statusQuery.data.steps.whatsapp.done,
        agent: statusQuery.data.steps.agent.done,
        activation: statusQuery.data.complete,
      }
    : null

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <a
        href="#onboarding-content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[60] focus:rounded-btn focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-ink focus:shadow-pop"
      >
        {t('layout.skipToContent')}
      </a>

      <header className="border-b border-line bg-surface">
        <div className="mx-auto w-full max-w-3xl px-4 pb-6 pt-5 sm:px-6">
          <div className="mb-6 flex flex-wrap items-center justify-center gap-2 text-center">
            <img src="/ecomAssistantLogo.svg" alt="" className="size-8" aria-hidden />
            <span className="text-base font-semibold tracking-tight text-ink">EcomAssistant</span>
            <span className="text-ink-faint" aria-hidden>
              ·
            </span>
            <span className="text-sm text-ink-muted">{t('layout.title')}</span>
          </div>

          <nav aria-label={t('layout.stepsLabel')}>
            <ol className="flex items-start justify-between gap-1 sm:gap-2">
              {STEPS.map((step, index) => {
                const current = index === currentStep
                const done = completed ? completed[step.key] : index < currentStep
                const label = t(`layout.${step.key}`)
                return (
                  <li key={step.path} className="flex min-w-0 flex-1 flex-col items-center">
                    <button
                      type="button"
                      onClick={() => navigate(step.path)}
                      aria-current={current ? 'step' : undefined}
                      className="flex w-full min-w-0 flex-col items-center gap-2 rounded-btn px-1 py-1 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                    >
                      <span
                        className={cn(
                          'flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-medium transition-colors',
                          done && 'border-brand-600 bg-brand-600 text-white',
                          current && 'border-2 border-brand-600 bg-surface text-brand-700 dark:text-brand-300',
                          !done && !current && 'border-line-strong bg-surface text-ink-faint',
                        )}
                      >
                        {done ? <Check className="size-4" aria-hidden /> : index + 1}
                      </span>
                      <span
                        className={cn(
                          'max-w-full truncate text-xs font-medium sm:text-sm',
                          current ? 'text-ink' : done ? 'text-ink-muted' : 'text-ink-faint',
                        )}
                      >
                        {done && <span className="sr-only">{t('layout.stepCompleted')} </span>}
                        {label}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </nav>

          <div
            className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-surface-sunken"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={STEPS.length}
            aria-valuenow={currentStep + 1}
            aria-label={progressLabel}
          >
            <div
              className="h-full rounded-full bg-brand-600 transition-all duration-500"
              style={{ width: `${((currentStep + 1) / STEPS.length) * 100}%` }}
            />
          </div>
        </div>
      </header>

      <main id="onboarding-content" className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
        <Outlet />
      </main>
    </div>
  )
}

export function OnboardingResume() {
  const { t } = useTranslation('onboarding')
  const { data, isError, refetch } = useOnboardingStatus()

  if (isError) {
    return (
      <ErrorState
        title={t('layout.resumeError')}
        description={t('layout.resumeErrorDescription')}
        onRetry={() => void refetch()}
        retryLabel={t('layout.retry')}
      />
    )
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
        <Card className="space-y-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-32" />
        </Card>
        <span className="sr-only" role="status">
          {t('layout.resuming')}
        </span>
      </div>
    )
  }

  if (data.complete) return <Navigate to="/dashboard" replace />
  return <Navigate to={`/onboarding/${data.nextStep}`} replace />
}
