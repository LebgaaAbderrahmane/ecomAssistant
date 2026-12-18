import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Route render error', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const isArabic = typeof document !== 'undefined' && document.documentElement.lang === 'ar'
    const isEnglish = typeof document !== 'undefined' && document.documentElement.lang === 'en'
    const title = isArabic ? 'حدث خطأ' : isEnglish ? 'Something went wrong' : 'Une erreur est survenue'
    const description = isArabic
      ? 'أعد تحميل الصفحة للمحاولة مرة أخرى.'
      : isEnglish
        ? 'Reload the page to try again.'
        : 'Rechargez la page pour réessayer.'
    const action = isArabic ? 'إعادة التحميل' : isEnglish ? 'Reload' : 'Recharger'

    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-6 text-ink">
        <div className="w-full max-w-md rounded-panel border border-line bg-surface p-6 text-center shadow-pop">
          <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-full bg-danger-soft text-danger">
            <AlertTriangle className="size-5" aria-hidden />
          </div>
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="mt-1 text-sm text-ink-muted">{description}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 h-10 rounded-btn bg-brand-600 px-4 text-sm font-medium text-white transition-colors hover:bg-brand-700 active:translate-y-px"
          >
            {action}
          </button>
        </div>
      </div>
    )
  }
}
