import { describe, expect, it } from 'vitest'
import {
  buildInitialCalendarSubscriptions,
  buildTripEvents,
  getMonthGridDateKeys,
  TRIPS_SOURCE_ID,
  type CalendarSubscription,
  migrateLegacyLunarFeeds,
  removeAllSystemSubscriptions,
  removeSubscriptionHard,
  reorderSubscriptions,
  sortSubscriptions,
  updateSubscriptionColor,
} from './calendar.model'

describe('calendar.model', () => {
  it('includes both boundary weeks across a spring clock change', () => {
    const dates = getMonthGridDateKeys(new Date(2026, 2, 15))
    expect(dates).toHaveLength(42)
    expect(dates[0]).toBe('2026-02-23')
    expect(dates[41]).toBe('2026-04-05')
  })

  it('sorts by order before source fallback', () => {
    const subs = [
      { id: 'custom-us', sourceType: 'custom' as const, name: 'US Holidays (custom)', order: 3 },
      { id: 'system-cn', sourceType: 'system' as const, name: 'Chinese Lunar', order: 0 },
      { id: 'custom-lunar', sourceType: 'custom' as const, name: 'Lunar url', order: 1 },
      { id: 'system-us', sourceType: 'system' as const, name: 'US Holidays', order: 2 },
    ]

    const sorted = sortSubscriptions(subs)

    expect(sorted.map((item) => item.id)).toEqual(['system-cn', 'custom-lunar', 'system-us', 'custom-us'])
  })

  it('provides expected built-in subscriptions without system defaults', () => {
    const initial = buildInitialCalendarSubscriptions()

    const names = initial.map((item) => item.name)
    expect(names).not.toContain('Chinese Lunar Calendar')
    expect(names).not.toContain('US Holidays & Major Observances')

    // No placeholder account calendars: only real, syncable ICS presets.
    expect(initial.some((item) => item.provider === 'google')).toBe(false)
    expect(initial.every((item) => item.provider === 'ics' && item.syncPermission === 'read')).toBe(true)
  })

  it('removeAllSystemSubscriptions filters all system records', () => {
    const subs: CalendarSubscription[] = [
      {
        id: 'system-cn',
        sourceType: 'system',
        name: 'Chinese Lunar',
        order: 0,
        provider: 'builtin',
        color: '#94a3b8',
        enabled: true,
        syncPermission: 'read',
      },
      {
        id: 'account-google',
        sourceType: 'account',
        name: 'Google',
        order: 1,
        provider: 'google',
        color: '#2563eb',
        enabled: true,
        syncPermission: 'read',
      },
      {
        id: 'custom-holiday',
        sourceType: 'custom',
        name: 'Holiday',
        order: 2,
        provider: 'ics',
        color: '#0ea5e9',
        enabled: true,
        syncPermission: 'read',
      },
      {
        id: 'system-us',
        sourceType: 'system',
        name: 'US Holidays',
        order: 3,
        provider: 'builtin',
        color: '#60a5fa',
        enabled: true,
        syncPermission: 'read',
      },
    ]

    const next = removeAllSystemSubscriptions(subs)
    expect(next.map((item) => item.id)).toEqual(['account-google', 'custom-holiday'])
  })

  it('removeSubscriptionHard removes target id', () => {
    const initial = buildInitialCalendarSubscriptions()
    const target = initial[0]

    const next = removeSubscriptionHard(initial, target.id)
    expect(next.find((item) => item.id === target.id)).toBeUndefined()
  })

  it('reorderSubscriptions rewrites order deterministically', () => {
    const subs: CalendarSubscription[] = [
      {
        id: 'a',
        sourceType: 'account',
        name: 'Google',
        order: 0,
        provider: 'google',
        color: '#2563eb',
        enabled: true,
        syncPermission: 'read',
      },
      {
        id: 'b',
        sourceType: 'custom',
        name: 'Holiday',
        order: 1,
        provider: 'ics',
        color: '#0ea5e9',
        enabled: true,
        syncPermission: 'read',
      },
      {
        id: 'c',
        sourceType: 'custom',
        name: 'Lunar',
        order: 2,
        provider: 'ics',
        color: '#10b981',
        enabled: true,
        syncPermission: 'read',
      },
    ]

    const reordered = reorderSubscriptions(subs, ['c', 'a', 'b'])

    expect(reordered.map((item) => item.id)).toEqual(['c', 'a', 'b'])
    expect(reordered.map((item) => item.order)).toEqual([0, 1, 2])
  })

  it('color update still works for active subscriptions', () => {
    const initial = buildInitialCalendarSubscriptions()
    const target = initial[0]

    const next = updateSubscriptionColor(initial, target.id, '#004d5a')

    expect(next.find((item) => item.id === target.id)?.color).toBe('#004d5a')
  })

  it('turns the legacy GitHub lunar feed into the built-in lunar calendar', () => {
    const legacy: CalendarSubscription = {
      id: 'custom-1771949129264',
      name: '农历',
      sourceType: 'custom',
      provider: 'ics',
      color: '#6b7280',
      enabled: false,
      syncPermission: 'read',
      order: 3,
      url: 'https://raw.githubusercontent.com/infinet/lunar-calendar/master/chinese_lunar_prev_year_next_year.ics',
    }
    const other: CalendarSubscription = { ...legacy, id: 'custom-other', name: 'Other', url: 'https://example.com/lunar.ics' }
    const webcal: CalendarSubscription = { ...legacy, id: 'custom-webcal', url: 'webcal://raw.githubusercontent.com/infinet/lunar-calendar/master/chinese_lunar.ics' }

    const [migrated, untouched, migratedWebcal] = migrateLegacyLunarFeeds([legacy, other, webcal])

    expect(migrated).toEqual({
      id: 'custom-1771949129264',
      name: '农历',
      sourceType: 'custom',
      provider: 'builtin',
      color: '#6b7280',
      enabled: false,
      syncPermission: 'read',
      order: 3,
    })
    expect(untouched).toBe(other)
    expect(migratedWebcal.provider).toBe('builtin')
    expect(migratedWebcal.url).toBeUndefined()
  })
})

describe('buildTripEvents', () => {
  const trip = { id: 'ace', title: 'Ace 展会', startDate: '2026-10-30', endDate: '2026-11-02' }

  it('marks every day of the trip that is on screen, counting the days', () => {
    const events = buildTripEvents([trip], ['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'])
    expect(events.map((event) => [event.dateKey, event.title])).toEqual([
      ['2026-10-30', 'Ace 展会'],
      ['2026-10-31', 'Ace 展会 · 2/4'],
      ['2026-11-01', 'Ace 展会 · 3/4'],
      ['2026-11-02', 'Ace 展会 · 4/4'],
    ])
    expect(events.every((event) => event.tripId === 'ace' && event.subscriptionId === TRIPS_SOURCE_ID)).toBe(true)
  })

  it('shows a one-day trip by its title alone and skips broken dates', () => {
    expect(buildTripEvents([{ ...trip, endDate: '2026-10-30' }], ['2026-10-30'])[0].title).toBe('Ace 展会')
    expect(buildTripEvents([{ ...trip, endDate: '2026-10-01' }], ['2026-10-30'])).toEqual([])
  })
})
