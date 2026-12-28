import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })

test.beforeEach(async ({ context }) => {
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
})

const titles = {
  bazi: 'BaZi',
  astrology: 'Astrology',
  tarot: 'Tarot',
  crm: 'Customer workspace',
  'habit-tracker': 'Habit Tracker',
  translation: 'Translate',
  'currency-exchange': 'Currency Exchange',
}

async function install(page: Page, key: keyof typeof titles) {
  await page.goto('/labs')
  const card = page.locator('.labs-card').filter({ has: page.getByRole('heading', { name: titles[key], exact: true }) })
  await card.getByRole('button', { name: 'Install' }).click()
  await expect(page.locator('#labs-actions-' + key)).toBeVisible()
}

async function checkIndicator(page: Page, group: string) {
  const bar = page.locator(group)
  const indicator = bar.locator('.ui-active-indicator')
  await expect(indicator).toBeVisible()
  await expect.poll(() => bar.evaluate(el => {
    const target = el.querySelector('[aria-pressed=true], [aria-selected=true], [aria-current=page]')!.getBoundingClientRect()
    const pill = el.querySelector('.ui-active-indicator')!.getBoundingClientRect()
    return Math.max(Math.abs(pill.left - target.left), Math.abs(pill.top - target.top), Math.abs(pill.width - target.width))
  })).toBeLessThan(2)
}

test('spending validates, edits, switches ranges and fills a fixed cost', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.adaptive-widget').first()).toBeVisible()
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('workbench-app')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('dashboard_layout', 'readwrite')
      tx.objectStore('dashboard_layout').put({ id: 'dashboard_layout', layoutVersion: 1, themeOverride: null,
        items: [{ key: 'spend', x: 0, y: 0, w: 8, h: 8 }], hiddenCardIds: [], createdAt: Date.now(), updatedAt: Date.now() })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  await page.locator('[data-widget="spend"] > button').click()
  const s = (part: string) => page.locator('.spend-detail__' + part)
  const entry = page.locator('#spend-quick-entry'), add = s('compose-actions button')
  await entry.fill('coffee 0')
  await add.click()
  await expect(entry).toHaveAttribute('aria-invalid', 'true')
  await entry.fill('coffee 28')
  await add.click()
  await expect(s('ledger')).toContainText('coffee')
  await s('row-actions button').first().click()
  await s('editor input[type=number]').fill('32')
  await s('editor button[type=submit]').click()
  await expect(s('row-amount')).toContainText('32')
  for (const i of [1, 0]) {
    await s('range button').nth(i).click()
    await expect(s('range button').nth(i)).toHaveAttribute('aria-pressed', 'true')
    await checkIndicator(page, '.spend-detail__range')
  }
  await s('date-controls button').first().click()
  await s('today').click()
  await expect(s('ledger')).toContainText('coffee')
  await s('row-actions button').last().click()
  await s('ledger .spend-detail__danger').click()
  await expect(s('row')).toHaveCount(0)
  await s('fixed button').first().click()
  await s('fixed-editor input').first().fill('Rent')
  await s('fixed-editor input[type=number]').fill('19')
  await s('fixed-editor button[type=submit]').click()
  await page.getByRole('button', { name: 'Fill Rent' }).click()
  await add.click()
  await expect(s('ledger')).toContainText('Rent')
  await s('fixed-edit').click()
  await s('fixed-editor .spend-detail__danger').click()
  await expect(s('fixed-list')).toHaveCount(0)
  await page.locator('[data-widget-close]').click()
})

test('CRM modes, profile, follow-up, opportunity and pipeline', async ({ page }) => {
  await install(page, 'crm')
  await page.goto('/crm')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  for (const i of [1, 0]) await page.locator('.crm-segmented button').nth(i).click()
  await checkIndicator(page, '.crm-segmented')
  await click('New customer')
  await page.getByLabel('Company name *').fill('Motion Studio')
  await click('Save customer')
  await click('Update details')
  await page.getByLabel('Company name *').fill('Motion Works')
  const contacts = page.locator('.crm-contact-editor')
  await click('Add contact')
  await contacts.first().locator('input').first().fill('Maya')
  await click('Add contact')
  await expect(contacts.nth(1).locator('input').first()).toBeFocused()
  await contacts.nth(1).locator('input').first().fill('Sam')
  await contacts.first().locator('button').click()
  const remaining = contacts.first().locator('input').first()
  await expect(remaining).toHaveValue('Sam')
  await expect(remaining).toBeFocused()
  await click('Save customer')
  await expect(page.getByRole('heading', { name: 'Motion Works', exact: true })).toBeVisible()
  for (const i of [1, 2, 3, 0]) await page.locator('.crm-activity-types button').nth(i).click()
  await checkIndicator(page, '.crm-activity-types')
  await page.getByLabel('Conversation notes', { exact: true }).fill('Discussed annual supply')
  await page.getByLabel('Next follow-up', { exact: true }).fill('Send proposal')
  await page.getByLabel('Follow-up date *').fill('2027-01-12')
  await click('Log & schedule')
  await expect(page.locator('.crm-task-row')).toContainText('Send proposal')
  await page.locator('.crm-task-check').click()
  await expect(page.locator('.crm-task-row')).toHaveCount(0)
  await click('Add opportunity')
  await page.getByLabel('Name *', { exact: true }).fill('Annual supply')
  await page.getByLabel('Amount', { exact: true }).fill('250')
  await click('Save opportunity')
  await page.locator('.crm-deal-row select').selectOption('proposal')
  await expect(page.locator('.crm-deal-row')).toHaveAttribute('data-stage', 'proposal')
  const stage = page.locator('.crm-deal-row select')
  await stage.selectOption('lost')
  await expect(page.getByLabel('Loss reason *')).toBeFocused()
  await click('Cancel')
  await expect(stage).toHaveValue('proposal')
  await expect(stage).toBeFocused()
  for (const i of [2, 1, 0]) {
    await page.locator('.crm-view-nav > button').nth(i).click()
    await checkIndicator(page, '.crm-view-nav')
  }
})

test('habits validate, check in, page through history, edit, archive and restore', async ({ page }) => {
  await install(page, 'habit-tracker')
  await page.goto('/habits')
  const click = (selector: string) => page.locator(selector).first().click()
  const save = '.habit-dialog__button--primary', menu = '.habit-card-menu summary'
  await click('.hb-header__add')
  await click(save)
  await expect(page.locator('#habit-name-error')).toBeVisible()
  await page.locator('#habit-name-input').fill('Reading')
  for (const target of ['.habit-extra', '.habit-dialog__icon-swatch:not(.is-active)', '.habit-dialog__color-swatch:not(.is-active)', save]) await click(target)
  await click('.habit-card-design__complete')
  await expect(page.locator('.habit-card-design__complete')).toHaveAttribute('aria-pressed', 'true')
  await click('.habit-card-design__calendar-toggle')
  await click('.habit-calendar__nav-button')
  await click('.habit-calendar__day')
  await expect(page.locator('.habit-calendar__day').first()).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.habit-calendar__nav-button').last().click()
  await click(menu)
  await click('.habit-card-menu button')
  await page.locator('#habit-name-input').fill('Evening reading')
  await click(save)
  await expect(page.locator('.habit-card-design__title')).toHaveText('Evening reading')
  await click(menu)
  await click('.habit-card-design__delete')
  await click('.habits-page-design__archived-item')
  await expect(page.locator('.habit-card-design__title')).toHaveText('Evening reading')
})

test('translation modes, cancellation, retry, copy, swap and templates', async ({ page }) => {
  await page.addInitScript(() => {
    let copies = 0
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => {
        if (++copies === 2) throw new Error('Denied')
        document.documentElement.dataset.copied = text
      },
    } })
  })
  let calls = 0
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('https://api.mymemory.translated.net/**', async route => {
    const attempt = ++calls
    if (attempt === 1) { await pending; return route.abort().catch(() => {}) }
    if (attempt === 2) return route.fulfill({ status: 503, json: {} })
    return route.fulfill({ json: { responseStatus: 200, responseData: { translatedText: '样例译文' } } })
  })
  await install(page, 'translation')
  await page.goto('/translation')
  const editor = page.getByTestId('translation-editor')
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  const source = editor.locator('textarea').first()
  const result = editor.locator('.translation-pane--result textarea')
  await button('Offline').click()
  await checkIndicator(page, '.translation-mode')
  await button('Online').click()
  await editor.getByLabel('Source language').selectOption('en')
  await editor.getByLabel('Target language').selectOption('zh')
  await source.fill('Sample text')
  await button('Translate').click()
  try {
    await expect.poll(() => calls).toBe(1)
    await button('Cancel').click()
  } finally { release() }
  await button('Translate').click()
  await expect(editor.getByRole('alert')).toContainText('unavailable')
  await button('Translate').click()
  await expect(result).toHaveValue('样例译文')
  await expect(editor.getByRole('alert')).toHaveCount(0)
  await button('Copy').click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', '样例译文')
  await expect(button('Copied')).toBeVisible()
  await button('Copied').click()
  await expect(editor.getByRole('alert')).toContainText('Copy failed')
  await button('Copy').click()
  await expect(button('Copied')).toBeVisible()
  await expect(editor.getByRole('alert')).toHaveCount(0)
  await button('Swap languages').click()
  await expect(source).toHaveValue('样例译文')
  await editor.getByText('Business expressions', { exact: true }).click()
  await editor.locator('.translation-expressions button').first().click()
  await expect(result).not.toHaveValue('')
  await button('Clear').click()
  await expect(result).toHaveValue('')
})

test('currency targets, periods, swap and independent error recovery', async ({ page }) => {
  let fail = false
  const rates: Record<string, number> = { USD: 1, GBP: 2, CNY: 7, EUR: 3, JPY: 140, CAD: 4, AUD: 6 }
  await page.route('https://api.frankfurter.dev/**', route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/currencies')) return route.fulfill({ json: Object.fromEntries(Object.keys(rates).map(c => [c, c])) })
    if (fail) return route.fulfill({ status: 503, json: {} })
    const base = url.searchParams.get('base')!, symbol = url.searchParams.get('symbols')
    const ratio = (code: string) => rates[code] / rates[base]
    if (symbol) return route.fulfill({ json: { rates: {
      '2026-12-18': { [symbol]: ratio(symbol) }, '2026-12-19': { [symbol]: ratio(symbol) + 0.02 },
    } } })
    return route.fulfill({ json: { date: '2026-12-19', rates: Object.fromEntries(Object.keys(rates).map(c => [c, ratio(c)])) } })
  })
  await install(page, 'currency-exchange')
  await page.goto('/currency-exchange')
  await expect(page.locator('.currency-chart')).toBeVisible()
  await page.locator('#currency-amount').fill('123.45')
  await page.locator('.currency-add select').selectOption('AUD')
  await page.locator('.currency-add button').click()
  await page.locator('[data-currency="AUD"]').click()
  await expect(page.locator('[data-currency="AUD"]')).toHaveAttribute('aria-pressed', 'true')
  for (const period of await page.locator('.currency-periods button').all()) {
    await period.click()
    await expect(period).toHaveAttribute('aria-pressed', 'true')
    await checkIndicator(page, '.currency-periods')
  }
  await page.locator('.currency-remove[aria-label$="AUD"]').click()
  await expect(page.locator('[data-currency="AUD"]')).toHaveCount(0)
  await page.locator('.currency-input select').selectOption('GBP')
  await expect(page.locator('[data-currency="USD"] b number-flow-react')).toHaveAccessibleName('61.73')
  fail = true
  await page.locator('.currency-trend-head button').click()
  await expect(page.locator('.currency-error')).toHaveCount(2)
  fail = false
  await page.getByRole('button', { name: 'Retry conversion' }).click()
  await page.getByRole('button', { name: 'Retry history' }).click()
  await expect(page.locator('.currency-error')).toHaveCount(0)
  await expect(page.locator('.currency-chart')).toBeVisible()
  await expect(page.locator('#currency-amount')).toHaveValue('123.45')
})

test('trip itinerary modes and checklist progress follow real clicks', async ({ page }) => {
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  const sections = page.locator('.trip-detail-layout aside nav button')
  await sections.nth(1).click()
  const modes = page.locator('.trip-itinerary-actions [role=tab]')
  for (const i of [1, 2, 0]) {
    await modes.nth(i).click()
    await expect(modes.nth(i)).toHaveAttribute('aria-selected', 'true')
    await checkIndicator(page, '.trip-view-toggle')
  }
  await sections.nth(6).click()
  const check = page.getByRole('checkbox', { name: 'Passport valid >6mo' })
  const count = page.locator('.trip-detail-layout p[aria-live="polite"] .sr-only')
  await expect(check).not.toBeChecked()
  await check.click()
  await expect(check).toBeChecked()
  await expect(count).toHaveText(/^1 of /)
  await check.click()
  await expect(check).not.toBeChecked()
  await expect(count).toHaveText(/^0 of /)
})

test('calendar crosses a year, repeats forward and reverses without stale selection', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-31T12:00:00'))
  await page.goto('/calendar')
  const panel = page.locator('#calendar-day-panel')
  const date = panel.locator('time')
  const title = page.locator('.calendar-main-title')
  const arrows = page.locator('.calendar-toolbar__nav-btn')
  await panel.getByRole('button', { name: 'Next day' }).click()
  await expect(date).toHaveAttribute('datetime', '2027-01-01')
  await expect(title).toHaveText('January 2027')
  await arrows.last().click()
  await arrows.last().click()
  await expect(date).toHaveAttribute('datetime', '2027-03-01')
  await expect(title).toHaveText('March 2027')
  await arrows.first().click()
  await expect(date).toHaveAttribute('datetime', '2027-02-01')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await panel.getByRole('button', { name: 'Previous day' }).click()
  await expect(date).toHaveAttribute('datetime', '2027-01-31')
  await expect(title).toHaveText('January 2027')
  await expect.poll(() => title.evaluate(el => el.getAnimations().length)).toBe(0)
})

test('project people count follows successive additions and survives tab changes', async ({ page }) => {
  await page.goto('/projects')
  await page.locator('.pj-empty .pj-new-btn').click()
  const title = page.locator('.pd-v2__title-input')
  await title.fill('Motion studio')
  await title.press('Control+Enter')
  await page.locator('.pj-card-hero').click()
  const people = page.getByRole('tab', { name: 'People' })
  await people.click()
  const count = page.locator('.pd-section-title .pd-count number-flow-react')
  const add = { name: 'Add Person', exact: true }
  for (const [i, name] of ['Robin', 'Maple'].entries()) {
    await page.getByRole('button', add).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
    await dialog.getByRole('button', add).click()
    await expect(page.locator('.pd-person-card')).toHaveCount(i + 1)
    await expect(count).toHaveAccessibleName(String(i + 1))
  }
  await page.getByRole('tab', { name: 'Notes' }).click()
  await people.click()
  await expect(count).toHaveAccessibleName('2')
})

test('symbolic tools share a local profile and move the selection with the date and planet', async ({ page }) => {
  await install(page, 'bazi')
  await page.goto('/bazi')
  const form = page.locator('#birth-form')
  await form.locator('input[placeholder="YYYY-MM-DD"]').fill('1994-03-16')
  await form.locator('input[type="time"]').fill('09:20')
  await form.getByLabel('Luck-cycle direction parameter').selectOption('female')
  await form.locator('.birth-advanced summary').click()
  await form.locator('input[list="symbolic-zones"]').fill('Asia/Shanghai')
  await form.getByRole('button', { name: 'Save and calculate' }).click()
  const tabs = page.locator('.symbolic-tabs button')
  await tabs.nth(1).click()
  await page.locator('.bazi-element-details summary').first().click()
  await tabs.nth(2).click()
  for (const i of [1, 3, 0]) {
    const period = page.locator('.bazi-luck-picker button').nth(i)
    await period.click()
    await expect(period).toHaveAttribute('aria-pressed', 'true')
    await checkIndicator(page, '.bazi-luck-picker')
  }
  await install(page, 'astrology')
  await page.goto('/astrology')
  const sources = page.locator('.astro-source-tabs button')
  await sources.last().click()
  await page.locator('.astro-sign-grid button').nth(3).click()
  await expect(page.locator('.astro-sign-portrait')).toBeVisible()
  await sources.first().click()
  await checkIndicator(page, '.astro-source-tabs')
  await tabs.nth(1).click()
  const planets = page.locator('.astro-planet-picker button')
  for (const planet of await planets.all()) await planet.click()
  await checkIndicator(page, '.astro-planet-picker')
})

test('tarot saves a card and reflection and keeps history accessible', async ({ page }) => {
  await install(page, 'tarot')
  await page.goto('/tarot')
  await page.getByRole('checkbox', { name: 'Include reversals' }).click()
  await page.getByRole('button', { name: 'Confirm and shuffle' }).click()
  // The last card normally auto-saves. A failed write exposes the manual retry.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'local_symbolic' && args[0]?.kind === 'tarot') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Test write failure', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  await page.locator('.tarot-deck-card').nth(3).click()
  const confirm = page.getByRole('button', { name: 'Save spread and continue' })
  await expect(page.locator('.symbolic-error')).toBeVisible()
  await confirm.click()
  await page.locator('.tarot-card-button').first().click()
  const reflection = page.locator('.tarot-reflection')
  await reflection.locator('textarea').fill('Synthetic test reflection')
  await reflection.getByRole('button', { name: 'Save reflection' }).click()
  await expect(reflection.getByRole('status')).toHaveText('Saved')
  const tabs = page.locator('.symbolic-tabs button')
  for (const tab of await tabs.all()) await tab.click()
  await tabs.first().click()
  await expect(reflection.locator('textarea')).toHaveValue('Synthetic test reflection')
})

test('timeline recap and burst keep their own expanded states', async ({ page }) => {
  await page.goto('/calendar')
  const entry = page.locator('#calendar-day-panel .widget-todos__input')
  for (let index = 1; index <= 5; index++) {
    const title = 'Timeline test ' + index
    await entry.fill(title)
    await entry.press('Enter')
    await expect(page.locator('#calendar-day-panel')).toContainText(title)
  }
  await page.locator('a[href="/timeline"]').first().click()
  const recap = page.locator('.timeline-page__recap-toggle')
  const burst = page.locator('.timeline-burst__toggle').first()
  await recap.click()
  await expect(page.locator('.timeline-page__recap-body')).toBeVisible()
  await burst.click()
  await expect(page.locator('.timeline-more')).toHaveCount(5)
  await recap.click()
  await expect(recap).toHaveAttribute('aria-expanded', 'false')
  await expect(burst).toHaveAttribute('aria-expanded', 'true')
  await burst.click()
  await expect(page.locator('.timeline-more')).toHaveCount(0)
})

test('habit creation shows a write error and retries the same draft', async ({ page }) => {
  await install(page, 'habit-tracker')
  await page.goto('/habits')
  await page.locator('.hb-header__add').click()
  const name = page.locator('#habit-name-input')
  await name.fill('Reading on the train')
  await page.evaluate(() => {
    for (const method of ['put', 'add'] as const) {
      const original = IDBObjectStore.prototype[method]
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'habits') {
          IDBObjectStore.prototype[method] = original
          throw new DOMException('Test disk full', 'QuotaExceededError')
        }
        return original.apply(this, args)
      }
    }
  })
  const save = page.locator('.habit-dialog__button--primary')
  await save.click()
  await expect(page.locator('.habit-dialog__error')).toContainText('Could not save')
  await expect(name).toHaveValue('Reading on the train')
  await save.click()
  await expect(page.locator('.habit-card-design__title')).toHaveText('Reading on the train')
})

test('CRM replaces stale CSV selections, contains long filenames and returns keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await install(page, 'crm')
  await page.goto('/crm')
  const trigger = page.getByRole('button', { name: 'Import / export' })
  await trigger.click()
  const panel = page.locator('.crm-import')
  const chooser = panel.locator('input[type=file]')
  const submit = panel.getByRole('button', { name: 'Import customers' })
  const select = (name: string, buffer: Buffer) => chooser.setInputFiles({ name, mimeType: 'text/csv', buffer })
  const csv = Buffer.from('mode,name\nb2b,Orchid')
  await select('a'.repeat(120) + '.csv', csv)
  await expect(submit).toBeVisible()
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await select('large.csv', Buffer.alloc(2_000_001))
  await expect(panel.getByRole('alert')).toContainText('2 MB')
  await expect(submit).toHaveCount(0)
  await select('retry.csv', csv)
  await submit.click()
  await expect(panel.getByRole('status')).toContainText('Imported 1')
  await expect(chooser).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(panel).toHaveCount(0)
})

test('CRM ignores a late CSV read after closing and reopening import', async ({ page }) => {
  await install(page, 'crm')
  await page.goto('/crm')
  const trigger = page.getByRole('button', { name: 'Import / export' })
  await trigger.click()
  const panel = page.locator('.crm-import')
  await page.evaluate(() => {
    File.prototype.text = () => new Promise<string>(resolve => {
      window.addEventListener('finish-read', () => resolve('mode,name\nb2b,Stale'), { once: true })
    })
  })
  await panel.locator('input[type=file]').setInputFiles({ name: 'slow.csv', mimeType: 'text/csv', buffer: Buffer.from('x') })
  await expect(panel).toHaveAttribute('aria-busy', 'true')
  await panel.getByRole('button', { name: 'Close import/export' }).click()
  await trigger.click()
  await page.evaluate(() => window.dispatchEvent(new Event('finish-read')))
  await expect(panel).toHaveAttribute('aria-busy', 'false')
  await expect(panel.getByRole('button', { name: 'Import customers' })).toHaveCount(0)
  await expect(panel.locator('input[type=file]')).toBeFocused()
})

test('CRM keyboard undo keeps the mobile toolbar visible and returns focus to the list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await install(page, 'crm')
  await page.goto('/crm')
  await page.getByRole('button', { name: 'Import / export' }).click()
  await page.locator('.crm-import input[type=file]').setInputFiles({
    name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from('mode,name\nb2b,Orchid'),
  })
  await page.getByRole('button', { name: 'Import customers' }).click()
  await expect(page.locator('.crm-import [role=status]')).toContainText('Imported 1')
  await page.getByRole('button', { name: 'Close import/export' }).click()
  await page.locator('.crm-view-nav > button').nth(1).click()
  await page.getByRole('checkbox', { name: 'Select Orchid' }).click()
  await page.getByRole('button', { name: 'Archive selected' }).click()
  await page.getByRole('button', { name: 'Undo archive' }).press('Enter')
  await expect(page.locator('.crm-list-pane')).toBeFocused()
  const notice = page.getByText('Restored 1.')
  await expect(notice).toBeInViewport()
  const toolbar = page.locator('.crm-list-toolbar')
  const box = (await toolbar.boundingBox())!
  await expect.poll(async () => (await notice.boundingBox())?.y).toBeGreaterThanOrEqual(box.y + box.height - 1)
  await page.keyboard.press('Tab')
  await expect(page.locator('.crm-search input')).toBeFocused()
})

test('CRM blocks duplicate submission and keeps the draft when a delayed write fails', async ({ page }) => {
  await install(page, 'crm')
  await page.goto('/crm')
  await page.getByRole('button', { name: 'New customer', exact: true }).click()
  await page.getByLabel('Company name *').fill('Draft test')
  await page.getByRole('button', { name: 'Save customer' }).click()
  const notes = page.getByLabel('Conversation notes', { exact: true })
  await notes.fill('First contact')
  await page.getByLabel('Next follow-up', { exact: true }).fill('Send a sample')
  await page.getByLabel('Follow-up date *').fill('2032-06-08')
  await page.getByRole('button', { name: 'Log & schedule' }).click()
  await expect(notes).toHaveValue('')
  await notes.fill('Keep the draft')
  // Keep a competing transaction open so the browser can paint the pending state.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('workbench-app')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('crm_activities', 'readwrite')
      const store = tx.objectStore('crm_activities')
      const add = IDBObjectStore.prototype.add
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name !== 'crm_activities') return add.apply(this, args)
        IDBObjectStore.prototype.add = add
        throw new DOMException('Test write failure', 'QuotaExceededError')
      }
      const deadline = Date.now() + 12000
      const hold = () => {
        if (!document.documentElement.hasAttribute('data-release') && Date.now() < deadline) {
          store.count().onsuccess = hold
        }
      }
      hold()
      tx.oncomplete = () => db.close()
      resolve()
    }
  }))
  const save = page.getByRole('button', { name: 'Save activity' })
  const width = await save.evaluate(el => el.clientWidth)
  await save.click()
  try {
    await expect(save).toHaveAttribute('aria-busy', 'true')
    await expect(save).toBeDisabled()
    await expect(notes).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Add opportunity' })).toBeDisabled()
    expect(await save.evaluate(el => el.clientWidth)).toBe(width)
    await expect.poll(() => save.evaluate(el => getComputedStyle(el, '::after').content)).not.toBe('none')
    await page.locator('.crm-task-row a').click()
  } finally {
    await page.evaluate(() => document.documentElement.setAttribute('data-release', ''))
  }
  await expect(notes).toBeEnabled()
  await expect(notes).toHaveValue('Keep the draft')
  await expect(page.getByText(/Could not save/)).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.crm-detail-body .crm-error')).toBeInViewport({ ratio: 0.9 })
  await page.locator('.crm-detail-header').evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await page.locator('.crm-back').click()
  await page.locator('.crm-view-nav button').nth(1).click()
  await page.locator('.crm-customer-select').filter({ hasText: 'Draft test' }).click()
  await expect(notes).toHaveValue('Keep the draft')
  await page.setViewportSize({ width: 1440, height: 900 })
  await save.click()
  await expect(notes).toHaveValue('')
  await expect(page.getByText('Conversation saved.')).toBeVisible()
  await page.evaluate(() => localStorage.setItem('tasks_page_view_mode', 'list'))
  await page.locator('.crm-task-row a').click()
  await page.getByRole('button', { name: 'Back to customer' }).click()
  await expect(notes).toHaveValue('')
})

test('CRM task return belongs only to the linked drawer in list view', async ({ page }) => {
  await install(page, 'crm')
  await page.goto('/crm')
  await page.evaluate(() => localStorage.setItem('tasks_page_view_mode', 'list'))
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  for (const name of ['Orchid East', 'Ocean West']) {
    await click('New customer')
    await page.getByLabel('Company name *').fill(name)
    await click('Save customer')
    await page.getByLabel('Next follow-up', { exact: true }).fill('Send samples')
    await page.getByLabel('Follow-up date *').fill('2032-06-08')
    await click('Log & schedule')
    await expect(page.locator('.crm-task-row a')).toBeVisible()
    if (name === 'Orchid East') await page.locator('.crm-close-detail:visible').click()
  }
  await page.locator('.crm-task-row a').click()
  const back = page.getByRole('button', { name: 'Back to customer' })
  await expect(back).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.task-drawer-panel')).toHaveCount(0)
  await expect(page).toHaveURL(/\/tasks$/)
  await page.getByText('Orchid East · Send samples', { exact: true }).first().click()
  await expect(page.locator('.task-detail-title-input')).toHaveValue(/Orchid East/)
  await expect(back).toHaveCount(0)
  await page.getByRole('link', { name: /Customer · Orchid East/ }).click()
  await expect(page.locator('.crm-detail-name')).toContainText('Orchid East')
})

test('CRM preserves independent edits made before either copy of a tab submits', async ({ page, context }) => {
  await install(page, 'crm')
  await page.goto('/crm')
  await page.getByRole('button', { name: 'New customer', exact: true }).click()
  await page.getByLabel('Company name *').fill('Draft test')
  await page.getByRole('button', { name: 'Save customer' }).click()
  const notes = (tab: Page) => tab.getByLabel('Conversation notes', { exact: true })
  const save = (tab: Page) => tab.getByRole('button', { name: 'Save activity' }).click()
  await notes(page).fill('Initial inquiry')
  const drafts = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith('focusgo:crm-drafts:')))
  const copy = await context.newPage()
  await copy.addInitScript(entries => {
    for (const [key, value] of entries) sessionStorage.setItem(key, value)
  }, drafts)
  await copy.goto(page.url())
  await expect(notes(copy)).toHaveValue('Initial inquiry')
  await notes(page).fill('Called the buyer')
  await notes(copy).fill('Visited the store')
  await save(page)
  await expect(copy.locator('.crm-detail-body article').filter({ hasText: 'Called the buyer' })).toHaveCount(1)
  await save(copy)
  await expect(notes(copy)).toHaveValue('')
  await copy.close()
  await page.reload()
  for (const entry of ['Called the buyer', 'Visited the store']) {
    await expect(page.locator('.crm-detail-body article').filter({ hasText: entry })).toHaveCount(1)
  }
})

test('CRM search respects an unsaved opportunity and opens the selected customer above import', async ({ page }) => {
  await install(page, 'crm')
  await page.goto('/crm')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const find = async (query: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.command-palette input').fill(query)
    await page.locator('.command-palette [data-value^="customer:"]').click()
  }
  for (const name of ['Ocean West', 'Orchid East']) {
    await click('New customer')
    await page.getByLabel('Company name *').fill(name)
    if (name === 'Ocean West') {
      await page.locator('.crm-optional summary').click()
      await page.getByLabel('Industry', { exact: true }).fill('Aeronautics')
    }
    await click('Save customer')
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    if (name === 'Ocean West') await page.locator('.crm-close-detail:visible').click()
  }
  await click('Update details')
  await page.getByLabel('Company name *').fill('Ocean West')
  await click('Save customer')
  await expect(page.getByRole('button', { name: 'Open existing customer' })).toBeVisible()
  await click('Cancel')
  await expect(page.locator('.crm-error')).toHaveCount(0)
  await click('Add opportunity')
  const title = page.getByLabel('Name *', { exact: true })
  await title.fill('Orange sky')
  const url = page.url()
  await find('Aeronautics')
  await expect(page.getByRole('alertdialog')).toContainText('Orchid East')
  await click('Keep editing')
  await expect(page).toHaveURL(url)
  await expect(title).toHaveValue('Orange sky')
  await expect(title).toBeFocused()
  await find('Ocean West')
  await click('Discard and leave')
  await expect(page.getByRole('heading', { name: 'Ocean West', exact: true })).toBeVisible()
  await click('Import / export')
  await expect(page.locator('.crm-import')).toBeVisible()
  const length = await page.evaluate(() => history.length)
  await find('Ocean West')
  await expect(page.locator('.crm-import')).toHaveCount(0)
  expect(await page.evaluate(() => history.length)).toBe(length)
})
