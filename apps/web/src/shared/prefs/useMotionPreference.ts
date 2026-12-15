import { useMemo } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { usePreferences } from './usePreferences'

export const useMotionPreference = () => {
  const { uiAnimationsEnabled } = usePreferences()
  const systemReduced = useMediaQuery('(prefers-reduced-motion: reduce)')

  return useMemo(
    () => ({
      uiAnimationsEnabled,
      reduceMotion: !uiAnimationsEnabled || systemReduced,
    }),
    [uiAnimationsEnabled, systemReduced]
  )
}
