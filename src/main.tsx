import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import AuthProvider from './auth/AuthProvider'
import ClockProvider from './lib/ClockProvider'
import SettingsProvider from './lib/SettingsProvider'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ClockProvider>
          <SettingsProvider>
            <App />
          </SettingsProvider>
        </ClockProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
