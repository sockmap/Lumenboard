import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app.tsx'
import { SessionProvider } from './lib/session.tsx'
import './styles.css'
import { Toaster } from './ui/toast.tsx'

const root = document.getElementById('root')
if (!root) throw new Error('The page is missing its root element')

createRoot(root).render(
  <StrictMode>
    <SessionProvider>
      <App />
      <Toaster />
    </SessionProvider>
  </StrictMode>,
)
