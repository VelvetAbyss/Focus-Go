import { useEffect, useState, type ReactNode } from 'react'
import BrandLoader from '../shared/ui/loading/BrandLoader'
import { usePreferences } from '../shared/prefs/usePreferences'
import { loadLanguage } from '../shared/i18n/translator'
import { syncedPreferencesRepo } from '../data/repositories/syncedPreferencesRepo'
import { applyTheme, resolveInitialTheme } from '../shared/theme/theme'
import type { LanguageCode } from '../shared/i18n/types'
import { installMotionVisibilityController } from '../shared/utils/motionVisibility'

// Install once at module evaluation time — runs before first render.
// Pauses all CSS animations when the tab is hidden (saves CPU/GPU/battery).
installMotionVisibilityController()

// A fast local read should never wait for the loading animation.
const SHOW_LOADER_MS = 150
const MAX_GATE_MS = 4000

let bootPromise: Promise<void> | null = null

const runBoot = (language: LanguageCode): Promise<void> => {
  if (bootPromise) return bootPromise
  let timeout: ReturnType<typeof setTimeout>
  const deadline = new Promise<void>((resolve) => { timeout = setTimeout(resolve, MAX_GATE_MS) })
  const work = Promise.allSettled([
    loadLanguage(language),
    syncedPreferencesRepo.hydrateLocalFromDb().then(() => applyTheme(resolveInitialTheme())),
  ])
  bootPromise = Promise.race([work.then(() => undefined), deadline]).finally(() => clearTimeout(timeout))
  return bootPromise
}

const AppBootGate = ({ children }: { children: ReactNode }) => {
  const { language } = usePreferences()
  const [ready, setReady] = useState(false)
  const [showLoader, setShowLoader] = useState(false)

  useEffect(() => {
    let cancelled = false
    const delay = window.setTimeout(() => setShowLoader(true), SHOW_LOADER_MS)
    void runBoot(language).then(() => {
      window.clearTimeout(delay)
      if (!cancelled) setReady(true)
    })
    return () => {
      cancelled = true
      window.clearTimeout(delay)
    }
  }, [language])

  if (!ready) return showLoader ? <BrandLoader variant="fullscreen" /> : null
  return <>{children}</>
}

export default AppBootGate
