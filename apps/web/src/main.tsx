import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// eslint-disable-next-line react-refresh/only-export-components
const DrillLab = lazy(() => import('./components/DrillLab.tsx'))
const isDrillLab =
  window.location.pathname === '/drill-lab' ||
  window.location.hash.startsWith('#/drill-lab')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isDrillLab ? (
      <Suspense
        fallback={
          <div className="min-h-screen bg-stone-950 text-stone-400 p-6 text-sm">
            Loading Drill Lab…
          </div>
        }
      >
        <DrillLab />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
