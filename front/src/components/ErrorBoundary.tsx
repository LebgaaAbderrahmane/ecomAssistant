import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Translation } from 'react-i18next'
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

    return (
      <Translation ns="common">
        {(t) => (
          <div className="flex min-h-dvh items-center justify-center bg-canvas p-6 text-ink">
            <div className="w-full max-w-md rounded-panel border border-line bg-surface p-6 text-center shadow-pop">
              <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-full bg-danger-soft text-danger">
                <AlertTriangle className="size-5" aria-hidden />
              </div>
              <h1 className="text-lg font-semibold">{t('errorBoundary.title')}</h1>
              <p className="mt-1 text-sm text-ink-muted">{t('errorBoundary.description')}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-5 h-10 rounded-btn bg-brand-600 px-4 text-sm font-medium text-white transition-colors hover:bg-brand-700 active:translate-y-px"
              >
                {t('errorBoundary.reload')}
              </button>
            </div>
          </div>
        )}
      </Translation>
    )
  }
}
