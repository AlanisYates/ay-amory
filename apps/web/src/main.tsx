import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// eslint-disable-next-line react-refresh/only-export-components
const DrillLab = lazy(() => import('./components/DrillLab.tsx'))
// eslint-disable-next-line react-refresh/only-export-components
const BarcodeLab = lazy(() => import('./components/BarcodeLab.tsx'))

const isDrillLab =
  window.location.pathname === '/drill-lab' ||
  window.location.hash.startsWith('#/drill-lab')
const isBarcodeLab =
  window.location.pathname === '/barcode-lab' ||
  window.location.hash.startsWith('#/barcode-lab')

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
    ) : isBarcodeLab ? (
      <Suspense
        fallback={
          <div className="min-h-screen bg-stone-950 text-stone-400 p-6 text-sm">
            Loading Barcode / UPC Lab…
          </div>
        }
      >
        <BarcodeLab />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
