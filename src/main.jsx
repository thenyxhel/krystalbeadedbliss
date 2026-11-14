import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { ToastProvider } from './components/Toast'
import { ThemeProvider } from './context/ThemeContext'
import { CartProvider } from './context/CartContext'
import { SaleProvider } from './context/SaleContext'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* Outermost, so it also catches a missing Supabase config at import time. */}
    <ErrorBoundary>
      {/* Opting into the v7 behaviours now: it silences the upgrade warnings
          and means the eventual React Router 7 bump is a version change
          rather than a behaviour change. */}
      <BrowserRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <ThemeProvider>
          {/* Inside ThemeProvider: a season layers token overrides on top of
              whichever theme is in force, so light/dark has to be settled
              first. */}
          <SaleProvider>
            <CartProvider>
              <ToastProvider>
                <App />
              </ToastProvider>
            </CartProvider>
          </SaleProvider>
        </ThemeProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
)
