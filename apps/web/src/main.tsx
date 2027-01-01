import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// eslint-disable-next-line react-refresh/only-export-components
const DrillLab = lazy(() => import('./components/DrillLab.tsx'))
// eslint-disable-next-line react-refresh/only-export-components
const TargetLab = lazy(() => import('./components/TargetLab.tsx'))
// eslint-disable-next-line react-refresh/only-export-components
const DesignSystemGallery = lazy(() => import('./design-system/DesignSystemGallery.tsx'))

const isDesignSystem =
  window.location.pathname === '/design-system' ||
  window.location.hash.startsWith('#/design-system')
const isDrillLab =
  window.location.pathname === '/drill-lab' ||
  window.location.hash.startsWith('#/drill-lab')
const isTargetLab =
  window.location.pathname === '/target-lab' ||
  window.location.hash.startsWith('#/target-lab')
const isDesignSystemPreview =
  new URLSearchParams(window.location.search).get('ds-preview') === '1'

function mount() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {isDesignSystem ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[var(--bg)] text-[var(--muted)] p-6 text-sm font-mono">
              Loading Design System…
            </div>
          }
        >
          <DesignSystemGallery />
        </Suspense>
      ) : isDrillLab ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[var(--bg)] text-[var(--muted)] p-6 text-sm">
              Loading Drill Lab…
            </div>
          }
        >
          <DrillLab />
        </Suspense>
      ) : isTargetLab ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[var(--bg)] text-[var(--muted)] p-6 text-sm">
              Loading Target Lab…
            </div>
          }
        >
          <TargetLab />
        </Suspense>
      ) : (
        <App />
      )}
    </StrictMode>,
  )
}

if (isDesignSystemPreview) {
  void import('./design-system/mockApi.ts').then(({ installDesignSystemPreview }) => {
    installDesignSystemPreview()
    mount()
  })
} else {
  mount()
}
