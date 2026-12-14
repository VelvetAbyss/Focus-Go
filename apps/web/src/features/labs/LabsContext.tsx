/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  canAccessFeature,
  loadLabsSnapshot,
  installFeature,
  removeFeature,
  restoreFeature,
  type FeatureCatalogItem,
  type UserSubscriptionRecord,
} from './labsApi'
import { canAccessHabitTracker } from './accessRules'
import type { FeatureKey } from '../../data/models/types'
import { liveQuery } from 'dexie'
import { db } from '../../data/db'
import { subscribeAuth } from '../../store/auth'

type LabsContextValue = {
  ready: boolean
  subscription: UserSubscriptionRecord | null
  catalog: FeatureCatalogItem[]
  canAccessHabitFeature: boolean
  habitState: 'available' | 'installed' | 'removed'
  refresh: () => Promise<void>
  install: (featureKey: FeatureKey) => Promise<void>
  remove: (featureKey: FeatureKey) => Promise<void>
  restore: (featureKey: FeatureKey) => Promise<void>
  canAccessFeature: (featureKey: FeatureKey) => Promise<boolean>
}

const LabsContext = createContext<LabsContextValue | null>(null)

const defaultHabitState = 'available' as const

export const LabsProvider = ({ children }: { children: React.ReactNode }) => {
  const [ready, setReady] = useState(false)
  const [subscription, setSubscription] = useState<UserSubscriptionRecord | null>(null)
  const [catalog, setCatalog] = useState<FeatureCatalogItem[]>([])

  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const next = await loadLabsSnapshot()
      if (request !== generation.current) return
      setSubscription(next.subscription)
      setCatalog(next.catalog)
    } finally {
      if (request === generation.current) setReady(true)
    }
  }, [])

  useEffect(() => subscribeAuth(() => void refresh()), [refresh])

  useEffect(() => {
    // liveQuery emits once on subscribe as well as on installation changes.
    const changes = liveQuery(() => db.featureInstallations.toArray()).subscribe({
      next: () => { void refresh() },
      error: () => { setReady(true) },
    })
    return () => {
      generation.current += 1
      changes.unsubscribe()
    }
  }, [refresh])

  const habitState = (catalog.find((item) => item.featureKey === 'habit-tracker')?.state ?? defaultHabitState)

  const value = useMemo<LabsContextValue>(() => {
    return {
      ready,
      subscription,
      catalog,
      canAccessHabitFeature: canAccessHabitTracker(subscription?.tier ?? 'free', habitState),
      habitState,
      refresh,
      install: async (featureKey) => {
        await installFeature(featureKey)
        await refresh()
      },
      remove: async (featureKey) => {
        await removeFeature(featureKey)
        await refresh()
      },
      restore: async (featureKey) => {
        await restoreFeature(featureKey)
        await refresh()
      },
      canAccessFeature: async (featureKey) => canAccessFeature(featureKey),
    }
  }, [catalog, habitState, ready, subscription, refresh])

  return <LabsContext.Provider value={value}>{children}</LabsContext.Provider>
}

export const useLabs = () => {
  const ctx = useContext(LabsContext)
  if (!ctx) throw new Error('useLabs must be used within LabsProvider')
  return ctx
}
