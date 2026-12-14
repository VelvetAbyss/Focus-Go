import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../data/db'
import {
  CURRENT_USER_ID,
  ensureLabsSeed,
  loadLabsSnapshot,
  getFeatureCatalog,
  getSubscription,
  installFeature,
  removeFeature,
  restoreFeature,
} from './labsApi'

const createStorage = () => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => void store.clear(),
  }
}

const getHabits = async () => (await getFeatureCatalog()).find((item) => item.featureKey === 'habit-tracker')
const getAiDigest = async () => (await getFeatureCatalog()).find((item) => item.featureKey === 'ai-digest')

describe('labsApi', () => {
  beforeEach(async () => {
    vi.stubGlobal('localStorage', createStorage())
    await db.delete()
    await db.open()
    localStorage.clear()
  })

  it('seeds a free subscription and leaves all available features unlocked', async () => {
    await ensureLabsSeed()

    const subscription = await getSubscription()
    const habits = await getHabits()
    const aiDigest = await getAiDigest()
    expect(subscription.userId).toBe(CURRENT_USER_ID)
    expect(subscription.tier).toBe('free')
    expect(subscription.role).toBe('admin')
    expect(habits?.state).toBe('available')
    expect(habits?.requiresPremium).toBe(false)
    expect(aiDigest?.state).toBe('available')
    expect(aiDigest?.requiresPremium).toBe(false)
  })

  it('reads each source once per dashboard refresh with an existing subscription', async () => {
    await ensureLabsSeed()
    const subscriptionReads = vi.spyOn(db.userSubscriptions, 'where')
    const installationReads = vi.spyOn(db.featureInstallations, 'where')
    try {
      const snapshot = await loadLabsSnapshot()
      expect(snapshot.subscription.userId).toBe(CURRENT_USER_ID)
      expect(snapshot.catalog.length).toBeGreaterThan(0)
      expect(subscriptionReads).toHaveBeenCalledTimes(1)
      expect(installationReads).toHaveBeenCalledTimes(1)
    } finally {
      subscriptionReads.mockRestore()
      installationReads.mockRestore()
    }
  })

  it('keeps translation opt-in and supports free install, remove and restore', async () => {
    const translation = async () => (await getFeatureCatalog()).find(item => item.featureKey === 'translation')
    expect(await translation()).toMatchObject({ state: 'available', comingSoon: false, requiresPremium: false })
    await installFeature('translation')
    expect((await translation())?.state).toBe('installed')
    await removeFeature('translation')
    expect((await translation())?.state).toBe('removed')
    await restoreFeature('translation')
    expect((await translation())?.state).toBe('installed')
  })

  it('supports installing, removing and restoring currency exchange', async () => {
    const feature = async () => (await getFeatureCatalog()).find(item => item.featureKey === 'currency-exchange')
    expect(await feature()).toMatchObject({ state: 'available', comingSoon: false })
    await installFeature('currency-exchange')
    expect((await feature())?.state).toBe('installed')
    await removeFeature('currency-exchange')
    expect((await feature())?.state).toBe('removed')
    await restoreFeature('currency-exchange')
    expect((await feature())?.state).toBe('installed')
  })

  it('ignores legacy premium hints', async () => {
    await ensureLabsSeed()
    localStorage.setItem('auth', JSON.stringify({ plan: 'premium' }))
    const next = await getSubscription()
    expect(next.tier).toBe('free')
  })

  it('runs install/remove/restore transitions', async () => {
    await ensureLabsSeed()
    localStorage.setItem('auth', JSON.stringify({ plan: 'premium' }))
    await getSubscription()

    await installFeature('habit-tracker')
    expect((await getHabits())?.state).toBe('installed')

    await removeFeature('habit-tracker')
    expect((await getHabits())?.state).toBe('removed')

    await restoreFeature('habit-tracker')
    expect((await getHabits())?.state).toBe('installed')
  })

  it('keeps all installs available without a plan switch', async () => {
    await ensureLabsSeed()

    const subscription = await getSubscription()
    const habits = await getHabits()

    expect(subscription.tier).toBe('free')
    expect(habits?.requiresPremium).toBe(false)
  })
})
