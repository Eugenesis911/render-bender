import { Component, type ErrorInfo, type ReactNode } from 'react'
import { t } from '../i18n'
import { uiLog } from '../lib/log'

// Ошибка рендера не оставляет пустое окно: пишем в лог и показываем, что делать.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    uiLog('error', 'react', error.message, { stack: error.stack, component: info.componentStack })
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash">
        <h2>{t('shell.crash.title')}</h2>
        <p className="mono">{this.state.error.message}</p>
        <p>{t('shell.crash.details')}</p>
        <div className="crash-f">
          <button className="btn" onClick={() => window.api.log.openDir()}>
            {t('shell.crash.openLogs')}
          </button>
          <button className="btn primary" onClick={() => window.location.reload()}>
            {t('shell.crash.reload')}
          </button>
        </div>
      </div>
    )
  }
}
