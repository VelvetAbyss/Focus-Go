import { useCallback, useMemo, useSyncExternalStore } from 'react'

const getServerSnapshot = () => false

export function useMediaQuery(query: string) {
  const media = useMemo(() => typeof window !== 'undefined' ? window.matchMedia?.(query) : undefined, [query])
  const subscribe = useCallback((notify: () => void) => {
    media?.addEventListener?.('change', notify)
    return () => media?.removeEventListener?.('change', notify)
  }, [media])

  return useSyncExternalStore(subscribe, () => media?.matches ?? false, getServerSnapshot)
}
