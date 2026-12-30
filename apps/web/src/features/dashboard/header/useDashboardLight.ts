import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react'
import type { ThemeMode } from '../../../shared/theme/theme'
import { useThemeMode } from '../../../shared/theme/useThemeMode'

type Light = { angle: number; strength: number }
const defaults: Record<ThemeMode, Light> = {
  light: { angle: -47, strength: 100 },
  dark: { angle: -38, strength: 108 },
}
const key = (theme: ThemeMode) => 'focusgo.dashboard.light.' + theme

function readLight(theme: ThemeMode): Light {
  const fallback = defaults[theme]
  try {
    const value = JSON.parse(localStorage.getItem(key(theme)) ?? 'null')
    const angle = value?.angle
    const strength = value?.strength
    return {
      angle: Number.isInteger(angle) && Math.abs(angle) <= 75 ? angle : fallback.angle,
      strength: Number.isInteger(strength) && strength >= 0 && strength <= 135 ? strength : fallback.strength,
    }
  } catch { return fallback }
}

// Keep the original preference keys so both themes retain their saved light.
export const WorkspaceLightContext = createContext<ReturnType<typeof useWorkspaceLight> | null>(null)

export function useDashboardLight() {
  return useContext(WorkspaceLightContext)
}

export function useWorkspaceLight() {
  const theme = useThemeMode()
  const [lights, setLights] = useState(() => ({ light: readLight('light'), dark: readLight('dark') }))
  const value = lights[theme]

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key === key('light') || event.key === key('dark')) {
        setLights({ light: readLight('light'), dark: readLight('dark') })
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  useLayoutEffect(() => {
    const shell = document.querySelector<HTMLElement>('.focus-shell')
    if (!shell || value.strength === 0) return
    shell.dataset.dashboardLight = theme
    shell.style.setProperty('--desk-source', (50 + value.angle * 2 / 3) + '%')
    shell.style.setProperty('--desk-cast', String(-value.angle / 75))
    shell.style.setProperty('--desk-power', String(value.strength / 100))
    return () => {
      delete shell.dataset.dashboardLight
      shell.style.removeProperty('--desk-source')
      shell.style.removeProperty('--desk-cast')
      shell.style.removeProperty('--desk-power')
    }
  }, [theme, value])

  function change(patch: Partial<Light>) {
    const next = { ...value, ...patch }
    setLights(current => ({ ...current, [theme]: next }))
    try { localStorage.setItem(key(theme), JSON.stringify(next)) } catch { /* Session only. */ }
  }
  return { value, change, reset: () => change(defaults[theme]) }
}
