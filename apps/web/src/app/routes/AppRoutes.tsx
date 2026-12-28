import { EditorExitContext } from '../../shared/navigation/useEditorExit'
import { takeOpenRequest } from '../../shared/navigation/openRequest'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLabs } from '../../features/labs/LabsContext'
import type { SymbolicModule } from '../../features/symbolic/types'
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { LEGACY_ROUTES, ROUTES } from './routes'
import BrandLoader from '../../shared/ui/loading/BrandLoader'
import ErrorBoundary from '../../shared/ui/ErrorBoundary'

const BaziPage = lazy(() => import('../../features/bazi/BaziPage'))
const AstrologyPage = lazy(() => import('../../features/astrology/AstrologyPage'))
const TarotPage = lazy(() => import('../../features/tarot/TarotPage'))

function InstalledSymbolicRoute({ feature, children }: { feature: SymbolicModule; children: ReactNode }) {
  const { ready, catalog } = useLabs()
  if (!ready) return <RouteFallback />
  if (!catalog.some(item => item.featureKey === feature && item.state === 'installed')) return <Navigate to={ROUTES.LABS} replace />
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>
}

const NotFoundPage = lazy(() => import('./NotFoundPage'))
const DashboardRoute = lazy(() => import('./DashboardRoute'))
const TimelinePage = lazy(() => import('../../features/timeline/pages/TimelinePage'))
const TasksPage = lazy(() => import('../../features/tasks/pages/TasksPage'))
const ProjectsPage = lazy(() => import('../../features/projects/pages/ProjectsPage'))
const ProjectDetailPage = lazy(() => import('../../features/projects/pages/ProjectDetailPage'))
const NotePage = lazy(() => import('../../features/notes/pages/NotePage'))
const CalendarPage = lazy(() => import('../../features/calendar/pages/CalendarPage'))
const TripsPage = lazy(() => import('../../features/trips/TripsPage'))
const TripDetailPage = lazy(() => import('../../features/trips/TripDetailPage'))
const FocusPage = lazy(() => import('../../features/focus/pages/FocusPage'))
const DiaryPage = lazy(() => import('../../features/diary/pages/DiaryPage'))
const SettingsRoute = lazy(() => import('./SettingsRoute'))
const TranslationPage = lazy(() => import('../../features/translation/TranslationPage'))
const CurrencyExchangePage = lazy(() => import('../../features/currency-exchange/CurrencyExchangePage'))
const CrmPage = lazy(() => import('../../features/crm/CrmPage'))
const LabsPage = lazy(() => import('../../features/labs/pages/LabsPage'))
const SupportPage = lazy(() => import('../../features/support/SupportPage'))
const HabitTrackerPage = lazy(() => import('../../features/habits/pages/HabitTrackerPage'))
const AdminPage = lazy(() => import('../../features/admin/pages/AdminPage'))

export const RouteFallback = () => (
  <BrandLoader variant="inline" data-testid="route-loader" />
)

const AppRoutes = () => {
  const requested = useLocation()
  // Keep the original editor mounted until a local edit or image paste is
  // backed up or saved, even on back/forward or a switch to another module.
  const [savingEditor, setSavingEditor] = useState<typeof requested | null>(null)
  const location = savingEditor ?? requested
  useEffect(() => {
    if (!savingEditor) return
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', confirmLeave)
    return () => window.removeEventListener('beforeunload', confirmLeave)
  }, [savingEditor])
  const pendingRoute = requested.pathname !== location.pathname || requested.search !== location.search
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const heldIndex = useRef<number | undefined>(undefined)
  const onSaving = useCallback((busy: boolean) => {
    if (busy) heldIndex.current = window.history.state?.idx
    setSavingEditor(busy ? location : null)
  }, [location])
  const savingProps = {
    requestedKey: pendingRoute ? requested.key : undefined,
    onSaving,
  }
  const exit = {
    ...savingProps,
    stay: () => {
      if (!pendingRoute) return
      if (requested.pathname === ROUTES.NOTE) takeOpenRequest('note')
      if (requested.pathname === ROUTES.TASKS) takeOpenRequest('task')
      // Return to the existing history entry, including after Forward or a multi-step Back.
      const index = window.history.state?.idx
      if (typeof index === 'number' && heldIndex.current !== undefined && heldIndex.current !== index) {
        navigate(heldIndex.current - index)
      } else if (navigationType === 'PUSH') navigate(-1)
      else navigate(location, { replace: navigationType === 'REPLACE', state: location.state })
    },
  }
  // The legal documents are panels of the same settings picker. Keep its focus and scroll.
  const routeKey = location.pathname.startsWith(ROUTES.SETTINGS + '/') ? ROUTES.SETTINGS : location.pathname

  return (
    <ErrorBoundary scope="route" resetKey={location.pathname}>
      <Routes key={routeKey} location={location}>
        <Route path={LEGACY_ROUTES.KNOWLEDGE} element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path="/rss" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path={ROUTES.DASHBOARD} element={<Suspense fallback={<RouteFallback />}><DashboardRoute /></Suspense>} />
        <Route path={ROUTES.TIMELINE} element={<Suspense fallback={<RouteFallback />}><TimelinePage /></Suspense>} />
        <Route path={ROUTES.PROJECTS} element={<Suspense fallback={<RouteFallback />}><ProjectsPage /></Suspense>} />
        <Route path={ROUTES.PROJECT_DETAIL} element={<Suspense fallback={<RouteFallback />}><ProjectDetailPage /></Suspense>} />
        <Route path={ROUTES.TASKS} element={<Suspense fallback={<RouteFallback />}><EditorExitContext.Provider value={exit}><TasksPage /></EditorExitContext.Provider></Suspense>} />
        <Route path={ROUTES.NOTE} element={<Suspense fallback={<RouteFallback />}><NotePage {...savingProps} /></Suspense>} />
        <Route path={ROUTES.CALENDAR} element={<Suspense fallback={<RouteFallback />}><CalendarPage /></Suspense>} />
        <Route path={ROUTES.TRIPS} element={<Suspense fallback={<RouteFallback />}><TripsPage /></Suspense>} />
        <Route path={ROUTES.TRIP_DETAIL} element={<Suspense fallback={<RouteFallback />}><TripDetailPage /></Suspense>} />
        <Route path={ROUTES.FOCUS} element={<Suspense fallback={<RouteFallback />}><FocusPage /></Suspense>} />
        <Route path={ROUTES.REVIEW} element={<Navigate to={ROUTES.DIARY} replace />} />
        <Route path={ROUTES.DIARY} element={<Suspense fallback={<RouteFallback />}><DiaryPage {...savingProps} /></Suspense>} />
        <Route path={`${ROUTES.SETTINGS}/*`} element={<Suspense fallback={<RouteFallback />}><SettingsRoute /></Suspense>} />
        <Route path={ROUTES.BAZI} element={<InstalledSymbolicRoute feature="bazi"><BaziPage /></InstalledSymbolicRoute>} />
        <Route path={ROUTES.ASTROLOGY} element={<InstalledSymbolicRoute feature="astrology"><AstrologyPage /></InstalledSymbolicRoute>} />
        <Route path={ROUTES.TAROT} element={<InstalledSymbolicRoute feature="tarot"><TarotPage /></InstalledSymbolicRoute>} />
        <Route path={ROUTES.TRANSLATION} element={<Suspense fallback={<RouteFallback />}><TranslationPage /></Suspense>} />
        <Route path={ROUTES.CURRENCY_EXCHANGE} element={<Suspense fallback={<RouteFallback />}><CurrencyExchangePage /></Suspense>} />
        <Route path={ROUTES.CRM} element={<Suspense fallback={<RouteFallback />}><EditorExitContext.Provider value={exit}><CrmPage /></EditorExitContext.Provider></Suspense>} />
        <Route path={ROUTES.LABS} element={<Suspense fallback={<RouteFallback />}><LabsPage /></Suspense>} />
        <Route path={ROUTES.SUPPORT} element={<Suspense fallback={<RouteFallback />}><SupportPage /></Suspense>} />
        <Route path={ROUTES.MEMBERSHIP} element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path={ROUTES.PREMIUM} element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path={ROUTES.PREMIUM_SUCCESS} element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path={ROUTES.HABITS} element={<Suspense fallback={<RouteFallback />}><HabitTrackerPage /></Suspense>} />
        <Route path={ROUTES.ADMIN} element={<Suspense fallback={<RouteFallback />}><AdminPage /></Suspense>} />
        <Route path="*" element={<Suspense fallback={<RouteFallback />}><NotFoundPage /></Suspense>} />
      </Routes>
    </ErrorBoundary>
  )
}

export default AppRoutes
