import { expect, test, type Page } from '@playwright/test'

test.use({
  locale: 'en-US',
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
    localStorage.setItem('workbench.ui.language', 'en')
    localStorage.setItem('workbench.uiAnimations.enabled', 'true')
  })
})

async function install(page: Page, key: 'habit-tracker' | 'currency-exchange') {
  await page.goto('/labs')
  const title = key === 'habit-tracker' ? 'Habit Tracker' : 'Currency Exchange'
  await page
    .locator('.labs-card')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    .getByRole('button', { name: 'Install' })
    .click()
  await expect(page.locator('#labs-actions-' + key)).toBeVisible()
}

async function habit(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-03T10:00:00'))
  await install(page, 'habit-tracker')
  await page.evaluate(async () => {
    const { createHabit, completeHabit } = await import('/src/features/habits/model/habitSchema.ts')
    const row = await createHabit({
      title: 'Read twenty minutes',
      description: 'Reading log',
      icon: '📚',
      color: '#457268',
      type: 'boolean',
      freezesAllowed: 0,
    })
    for (const date of ['2026-12-28', '2026-12-29', '2026-12-30', '2027-01-01', '2027-01-02', '2027-01-03'])
      await completeHabit(row, date)
  })
  await page.goto('/habits')
  await expect(page.locator('.habit-card-design__week-col')).toHaveCount(7)
}
test('one backfill joins only adjacent dates across years; undo breaks both bridges', async ({ page }) => {
  await habit(page)
  const week = page.locator('.habit-card-design__week')
  const bridges = week.locator('[data-joined=true]')
  const gap = week.getByRole('button', { name: '2026-12-31' })
  await expect(bridges).toHaveCount(4)
  await gap.click()
  await expect(bridges).toHaveCount(6)
  await expect(gap).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.habit-card-design__calendar-toggle').click()
  const grid = page.locator('.habit-calendar__grid')
  await expect(grid.locator('[data-joined=true]')).toHaveCount(1)
  await expect(grid.getByRole('button', { name: '2027-01-04' })).toBeDisabled()
  await page.locator('.habit-calendar__nav-button').first().click()
  await grid.getByRole('button', { name: '2026-12-31' }).click()
  await expect(bridges).toHaveCount(4)
  await expect(page.locator('.habit-calendar__title')).toContainText('December')
  await page.reload()
  await expect(bridges).toHaveCount(4)
})
test('failed habit writes keep the break untouched, then allow retry', async ({ page }) => {
  await habit(page)
  await page.evaluate(() => {
    // Fail the browser write once, regardless of the module instance loaded by Vite.
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'habit_logs') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('test write failed', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  const week = page.locator('.habit-card-design__week')
  const gap = week.getByRole('button', { name: '2026-12-31' })
  await gap.click()
  await expect(page.locator('.habit-card-design [role=alert]')).toBeVisible()
  await expect(week.locator('[data-joined=true]')).toHaveCount(4)
  await gap.click()
  await expect(week.locator('[data-joined=true]')).toHaveCount(6)
})

async function itinerary(page: Page) {
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  await page.locator('.trip-itinerary-actions').waitFor()
  await page.evaluate(async () => {
    const { tripsRepo } = await import('/src/data/repositories/tripsRepo.ts')
    const [trip] = await tripsRepo.list()
    const row = (id: string, title: string, startTime: string, endTime: string) => ({
      id,
      title,
      startTime,
      endTime,
      location: '',
      time: '',
      type: 'spot',
    })
    await tripsRepo.update(trip.id, {
      itinerary: [
        {
          ...trip.itinerary[0],
          items: [
            row('walk', 'Lakeside', '11:00', '13:00'),
            row('first', 'Gallery', '09:00', '10:30'),
            row('city', 'Old town', '12:30', '15:00'),
            row('open', 'Cafe', '', ''),
          ],
        },
      ],
    })
  })
  await page.reload()
  await page.locator('.trip-itinerary-actions').scrollIntoViewIfNeeded()
}
test('itinerary moves to real times, only the 30-minute overlap is striped, editing restores list focus', async ({
  page,
}) => {
  await itinerary(page)
  const tabs = page.locator('.trip-itinerary-actions [role=tab]')
  await tabs.nth(1).click()
  const blocks = page.locator('.trip-time-block')
  const walk = blocks.filter({ hasText: 'Lakeside' })
  await expect(walk).toContainText('30 min')
  await expect(walk.locator('.trip-time-hatch')).toHaveJSProperty('className', 'trip-time-hatch')
  expect(await walk.locator('.trip-time-hatch').evaluate((el) => [el.style.left, el.style.width])).toEqual([
    '75%',
    '25%',
  ])
  await expect(page.locator('.trip-time-pending')).toContainText('Cafe')
  await expect(page.locator('.trip-time-hatch')).toHaveCount(2)
  await walk.click()
  const fields = page.locator('.trip-activity-fields')
  await expect(fields.getByRole('textbox', { name: 'Activity', exact: true }).first()).toHaveValue('Lakeside')
  await expect(fields.getByRole('textbox', { name: 'Activity', exact: true }).first()).toBeFocused()
  await fields.getByRole('textbox', { name: 'End time' }).first().fill('12:30')
  await tabs.nth(1).click()
  await expect(page.locator('.trip-time-hatch')).toHaveCount(0)
  await tabs.first().click()
  await expect(page.locator('.trip-activity-toggle').first()).toContainText('Lakeside')
})
test('currency swap ignores stale history, retains input and reduces both movements', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let release!: () => void
  const stall = new Promise<void>((resolve) => (release = resolve))
  let stalled = false
  await page.route('https://api.frankfurter.dev/**', async (route) => {
    const u = new URL(route.request().url()),
      base = u.searchParams.get('base'),
      symbol = u.searchParams.get('symbols')
    const r = base === 'USD' ? 7 : 0.14286
    if (u.pathname.endsWith('currencies')) return route.fulfill({ json: { USD: 'Dollar', CNY: 'Yuan' } })
    if (symbol && base === 'CNY' && !stalled) {
      stalled = true
      await stall
    }
    if (symbol)
      return route.fulfill({
        json: { rates: { '2026-12-01': { [symbol]: r }, '2026-12-02': { [symbol]: r + 0.01 } } },
      })
    return route.fulfill({ json: { date: '2026-12-02', rates: { USD: r, CNY: r } } })
  })
  await install(page, 'currency-exchange')
  await page.goto('/currency-exchange')
  await expect(page.locator('.currency-chart')).toBeVisible()
  const swap = page.locator('.currency-trend-head button'),
    amount = page.locator('#currency-amount')
  await amount.fill('123.45')
  await swap.click()
  const sides = page.locator('.exchange-side')
  expect(await sides.evaluateAll(nodes => nodes.map(node => node.getAnimations().length))).toEqual([1, 1])
  await expect.poll(() => stalled).toBe(true)
  await expect(page.locator('.currency-chart')).toHaveCount(0)
  await swap.click()
  release()
  await expect(page.locator('.currency-chart')).toHaveAttribute('data-pair', 'USD/CNY')
  await expect(page.locator('.exchange-code')).toHaveText(['USD', 'CNY'])
  await expect(amount).toHaveValue('123.45')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await swap.click()
  await expect(page.locator('.currency-chart')).toHaveAttribute('data-pair', 'CNY/USD')
  await expect(page.locator('.exchange-code')).toHaveText(['CNY', 'USD'])
  expect(
    await page
      .locator('.exchange-side')
      .first()
      .evaluate((el) => el.getAnimations().length),
  ).toBe(0)
  expect(
    await page.locator('.currency-trend').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
})
