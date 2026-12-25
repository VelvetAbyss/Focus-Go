import { expect, test, type Page } from '@playwright/test'

test.use({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1280, height: 870 },
  serviceWorkers: 'block',
  reducedMotion: 'no-preference',
})
test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.addInitScript(() => {
    localStorage.setItem('workbench.ui.language', 'zh')
    localStorage.setItem('workbench.uiAnimations.enabled', 'true')
  })
})

async function world(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-15T17:45:00+08:00'))
  await page.addInitScript(() => {
    const cities = [
      { label: '上海', timeZone: 'Asia/Shanghai', latitude: 31.23, longitude: 121.47 },
      { label: '伦敦', timeZone: 'Europe/London', latitude: 51.51, longitude: -0.13 },
      { label: '纽约', timeZone: 'America/New_York', latitude: 40.71, longitude: -74.01 },
    ]
    localStorage.setItem(
      'workbench.dashboard.worldClockItems',
      JSON.stringify(cities.map((c) => ({ ...c, id: c.timeZone, searchValue: c.label }))),
    )
  })
  await page.goto('/')
  await page.locator('[data-widget="world_clock"] > button').click()
  await expect(page.locator('.wc-portrait')).toHaveCount(3)
}
async function library(page: Page) {
  await page.goto('/')
  await page.locator('.adaptive-widget').first().waitFor()
  await page.evaluate(async () => {
    const { booksRepo } = await import('/src/data/repositories/booksRepo.ts')
    await booksRepo.create({
      source: 'manual',
      sourceId: 'lighthouse',
      title: '海的另一页',
      authors: ['林岸'],
      reflection: '清晨，有雾。',
      status: 'reading',
      progress: 96,
      subjects: [],
      lastSyncedAt: Date.now(),
    })
  })
  await page.reload()
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.locator('[data-widget="library"] > button').click()
  await page.locator('.widget-detail .life-library-open').click()
  await expect(page.locator('.reading-binding')).toHaveAttribute('data-shelf', 'reading')
}
test('city scenes share the preview instant and release back to live time', async ({ page }) => {
  await world(page)
  const times = page.locator('.wc-portrait time')
  const slider = page.locator('.wc-day-controls input')
  await expect(times).toHaveText(['17:45', '09:45', '04:45'])
  const before = await page.evaluate(() => localStorage.getItem('workbench.dashboard.worldClockItems'))
  await slider.press('Home')
  await expect(times).toHaveText(['00:00', '16:00', '11:00'])
  await expect(page.locator('.wc-portrait small').last()).toContainText('14')
  await slider.press('ArrowRight')
  await expect(times.first()).toHaveText('00:05')
  await page.locator('.wc-day-play').click()
  await expect(times.first()).not.toHaveText('00:05')
  await page.locator('.wc-day-controls button').first().click()
  await expect(times.first()).toHaveText('17:45')
  await page.locator('.wc-scene-toggle').click()
  await expect(page.locator('.widget-detail .wc-globe')).toHaveCount(1)
  await page.locator('.wc-scene-toggle').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.wc-day-play')).toHaveText('后一小时')
  await page.locator('.wc-day-play').click()
  await expect(times.first()).toHaveText('18:45')
  expect(await page.evaluate(() => localStorage.getItem('workbench.dashboard.worldClockItems'))).toEqual(
    before,
  )
})
test('the saved book closes, stays filed and reopens; a failed write cannot finish it', async ({ page }) => {
  await library(page)
  const slider = page.locator('.life-modal__panel').getByRole('slider')
  const binding = page.locator('.reading-binding')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'books') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('failed', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  await slider.press('End')
  await expect(page.locator('.life-library-split [role=status]')).toBeVisible()
  await expect(binding).toHaveAttribute('data-shelf', 'reading')
  await expect(slider).toHaveAttribute('aria-valuenow', '96')
  await slider.press('End')
  await expect(binding).toHaveAttribute('data-shelf', 'finished')
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  await expect(page.locator('.life-library-split [role=status]')).toHaveCount(0)
  await page.reload()
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.locator('[data-widget="library"] > button').click()
  await page.locator('.widget-detail .life-library-open').click()
  await expect(binding).toHaveAttribute('data-shelf', 'finished')
  await slider.press('ArrowLeft')
  await expect(binding).toHaveAttribute('data-shelf', 'reading')
  await expect(slider).toHaveAttribute('aria-valuenow', '99')
})

async function budget(page: Page) {
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  await page.locator('.trip-itinerary-actions').waitFor()
  await page.evaluate(async () => {
    const { tripsRepo } = await import('/src/data/repositories/tripsRepo.ts')
    const [trip] = await tripsRepo.list()
    const labels = ['住宿', '交通', '餐饮', '门票']
    await tripsRepo.update(trip.id, {
      travelers: 3,
      budgetCurrency: 'CNY',
      budgetPlanned: 9200,
      budget: [3600, 2340, 1620, 900].map((planned, i) => ({
        ...trip.budget[i],
        planned,
        actual: 0,
        label: labels[i],
        emoji: ['🏨', '🚅', '🍣', '🎟'][i],
      })),
    })
  })
  await page.reload()
  await page.locator('.trip-wheel').waitFor()
  await page
    .locator('[data-section=budget]')
    .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
}
test('actual budget splits preserve category totals and respond to fast switches', async ({ page }) => {
  await budget(page)
  const mode = (m: string) => page.locator('[data-budget-mode=' + m + ']')
  const value = page.locator('.trip-wheel-value strong')
  const wheel = page.locator('.trip-wheel')
  const history = () =>
    page.evaluate(async () => {
      const { tripsRepo } = await import('/src/data/repositories/tripsRepo.ts')
      const [trip] = await tripsRepo.list()
      return trip.budget
    })
  const before = await history()
  await expect(value).toContainText('8,460')
  await mode('perPerson').click()
  await expect(value).toContainText('2,820')
  await expect(wheel.locator('circle')).toHaveCount(12)
  await wheel.locator('.trip-wheel-legend button').first().click()
  await expect(value).toContainText('1,200')
  await mode('total').click()
  await mode('perPerson').click()
  await mode('perDay').click()
  await expect(wheel.locator('circle')).toHaveCount(20)
  await expect(value).toContainText('720')

  await wheel.locator('.trip-wheel-legend button').first().press('Enter')
  await expect(value).toContainText('1,692')
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mode('total').click()
  expect(await wheel.locator('circle').count()).toBe(4)
  expect(await wheel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  expect(await history()).toEqual(before)
})
test('six cities fit on a small screen, preserving their aliases and dates across DST', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 812 })
  await page.clock.setFixedTime(new Date('2026-03-08T03:30:00Z'))
  await page.addInitScript(() => {
    const zones = [
      'America/New_York',
      'Europe/London',
      'Asia/Shanghai',
      'Asia/Kolkata',
      'America/Vancouver',
      'America/Los_Angeles',
    ]
    localStorage.setItem(
      'workbench.dashboard.worldClockItems',
      JSON.stringify(
        zones.map((timeZone, i) => ({
          timeZone,
          id: timeZone,
          label: 'City ' + i,
          alias: 'Team ' + i,
          searchValue: timeZone,
          latitude: 40 + i,
          longitude: -75 + i,
        })),
      ),
    )
  })
  await page.goto('/')
  await page.locator('[data-widget="world_clock"] > button').click()
  await expect(page.locator('.wc-portrait')).toHaveCount(6)
  const slider = page.locator('.wc-day-controls input'),
    first = page.locator('.wc-portrait').first()
  await expect(first).toContainText('Team 0')
  // Midnight in Shanghai is the previous afternoon in UTC. New York advances one hour on this day.
  await slider.press('Home')
  await expect(first.locator('time')).toHaveText('11:00')
  await slider.press('End')
  await expect(first.locator('time')).toHaveText('12:00')
  expect(
    await page.locator('.wc-daylight').evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1)
})
