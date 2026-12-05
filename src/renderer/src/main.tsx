import '@fontsource-variable/manrope'
import '@fontsource-variable/geist-mono'
import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { getLang } from './i18n'
import { installErrorHandlers, uiLog } from './lib/log'

installErrorHandlers()
// переносы, проверка орфографии и экранные чтецы — по языку интерфейса
document.documentElement.lang = getLang()
uiLog('info', 'app', 'renderer start', { lang: getLang() })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
