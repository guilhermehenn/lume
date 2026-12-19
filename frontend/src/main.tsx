import './styles/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App, applyTheme } from './app/App'
import { getSettings } from './data/store'

// Aplica o tema antes do primeiro desenho (sem piscar branco no modo escuro).
applyTheme(getSettings().theme)

// O Lume não usa service worker. Um que outro app local tenha registrado neste endereço (por ter
// usado a mesma porta antes) responderia no lugar do Lume, com as telas e o ícone dele: sai já.
try {
  void navigator.serviceWorker
    ?.getRegistrations()
    .then((registrations) => registrations.forEach((registration) => void registration.unregister()))
    .catch(() => undefined)
} catch {
  /* navegador sem service worker */
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
