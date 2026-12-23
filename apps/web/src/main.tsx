import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { SessionProvider } from './auth/session'
import { EnvironmentBanner } from './components/EnvironmentBanner'
import { ThemeProvider } from './theme'
import './index.css'
import './themes.css'

const root = document.getElementById('root')!

// public/old-browser.js marks the page when this browser is too old and shows "Please update your
// browser" there; starting the app would replace that message with a page that can't work.
if (!root.hasAttribute('data-too-old')) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <ThemeProvider>
        <SessionProvider>
          <BrowserRouter>
            <App />
            <EnvironmentBanner />
          </BrowserRouter>
        </SessionProvider>
      </ThemeProvider>
    </React.StrictMode>
  )
}
