import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n'
import App from './App.jsx'
import { NotificationProvider } from './context/NotificationContext'
import { initFcmPush } from './utils/fcmPushEngine'
import { installGlobalArabicNumeralNormalizer } from './utils/numeralNormalizer'

// Initialize native Firebase Cloud Messaging (FCM) Web Push
initFcmPush();

// Auto-convert Arabic-Indic & Persian numerals (٠-٩ / ۰-۹) and Arabic decimal mark (٫) to ASCII globally
installGlobalArabicNumeralNormalizer();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <NotificationProvider>
      <App />
    </NotificationProvider>
  </StrictMode>,
)
