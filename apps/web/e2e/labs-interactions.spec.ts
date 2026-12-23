import { expect, test, type Page } from '@playwright/test'

test.use({ viewport: { width: 320, height: 568 }, timezoneId: 'America/Los_Angeles', reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.addInitScript(() => {
    if (!localStorage.getItem('workbench.ui.language')) localStorage.setItem('workbench.ui.language', 'zh')
  })
})

async function install(page: Page, title: string) {
  await page.goto('/labs')
  const card = page.locator('.labs-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  await card.getByRole('button', { name: '安装' }).click()
  const row = page.locator('.labs-row--installed').filter({ hasText: title })
  await expect(row).toBeVisible()
  return row
}

test('removal names the tool and restores focus on cancellation and confirmation', async ({ page }) => {
  const row = await install(page, '客户管理')
  await row.locator('.labs-row-menu summary').click()
  const remove = row.getByRole('button', { name: '移除' })
  await remove.click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toHaveAccessibleName(/客户管理/)
  await page.keyboard.press('Escape')
  await expect(remove).toBeFocused()
  await remove.click()
  await dialog.getByRole('button', { name: '移除' }).click()
  await expect(page.locator('.labs-row--removed button')).toBeFocused()
  await expect(page.locator('.toast')).toHaveCount(1)
})

test('a CRM shortcut cannot leave a hidden customer selected for a bulk action', async ({ page }) => {
  await install(page, '客户管理')
  await page.goto('/crm')
  await page.getByRole('button', { name: /全部客户/ }).click()
  await page.getByRole('button', { name: '添加第一位客户' }).click()
  await page.locator('.crm-editor input[required]').first().fill('松风工作室')
  await page.getByRole('button', { name: '保存客户' }).click()
  await page.locator('.crm-back').click()
  await page.getByRole('checkbox', { name: '选择 松风工作室' }).check()
  await expect(page.locator('.crm-bulk')).toBeVisible()
  const due = page.locator('.crm-agenda-summary button').first()
  if (!await due.isVisible()) await page.locator('.crm-collapse-header').click()
  await due.click()
  await expect(page.locator('.crm-customer-row')).toHaveCount(0)
  await expect(page.locator('.crm-bulk')).toHaveCount(0)
})

test('habit dialog fits, and checking in keeps the selected local calendar month', async ({ page }) => {
  await install(page, '习惯追踪')
  await page.goto('/habits')
  const trigger = page.locator('.hb-header__add')
  await trigger.click()
  const name = page.locator('#habit-name-input')
  await expect(name).toBeFocused()
  await name.fill('Reading'.repeat(10))
  const panel = page.getByRole('dialog')
  await expect.poll(() => panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await name.fill('晚间读书')
  await page.locator('.habit-dialog__button--primary').click()
  await page.locator('.habit-card-design__calendar-toggle').click()
  const expected = await page.evaluate(() => new Date().toLocaleDateString('zh-CN', { month: 'long', year: 'numeric' }))
  const month = page.locator('.habit-calendar__title')
  await expect(month).toHaveText(expected)
  await expect(page.locator('.habit-calendar__weekday').first()).toHaveText('日')
  await page.locator('.habit-calendar__nav-button').first().click()
  const date = page.locator('.habit-calendar__day').first()
  await date.click()
  await expect(date).toHaveAttribute('aria-pressed', 'true')
  await expect(month).not.toHaveText(expected)
})

test('travel tabs use one tab stop and activate on navigation keys', async ({ page }) => {
  await page.goto('/trips')
  const tabs = page.locator('.trips-journal__view-switch [role=tab]')
  await tabs.first().click()
  for (const [key, index] of [['ArrowRight', 1], ['End', 3], ['ArrowRight', 0], ['ArrowLeft', 3], ['Home', 0]] as const) {
    await page.keyboard.press(key)
    await expect(tabs.nth(index)).toBeFocused()
    await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true')
  }
  await page.keyboard.press('Tab')
  await expect(page.locator('.trips-journal__new')).toBeFocused()
})

test('tool index and write retries stay usable by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 })
  await page.goto('/labs')
  const index = page.locator('.labs-page__stats')
  const installed = index.getByRole('button', { name: /已安装/ })
  const removed = index.getByRole('button', { name: /已移除/ })
  const first = page.locator('.labs-card button').first()
  const row = page.locator('#labs-actions-crm')
  const open = row.locator('a')
  await expect(installed).toBeDisabled()
  await index.getByRole('button', { name: /即将支持/ }).press('Enter')
  await expect(page.locator('.labs-previews summary')).toBeFocused()
  await expect(page.locator('.labs-previews')).toHaveAttribute('open', '')
  await index.getByRole('button', { name: /可添加/ }).press('Enter')
  await expect(first).toBeFocused()
  await expect(first).toBeInViewport({ ratio: 1 })

  const failNextWrite = () => page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'feature_installations') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Simulated write failure', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  await failNextWrite()
  await page.keyboard.press('Enter')
  await expect(page.locator('.labs-card [role=alert]')).toContainText('重试')
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(open).toBeFocused()
  await expect(installed).toBeEnabled()
  await expect(page.locator('.labs-error')).toHaveCount(0)

  await row.locator('summary').press('Enter')
  await row.getByRole('button', { name: '移除' }).press('Enter')
  const dialog = page.getByRole('alertdialog')
  const confirm = dialog.getByRole('button', { name: '移除' })
  await failNextWrite()
  await confirm.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('重试')
  await expect(page.locator('.toast')).toHaveCount(0)
  await expect(confirm).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await removed.press('Enter')
  const restore = row.getByRole('button', { name: '恢复' })
  await expect(restore).toBeFocused()
  await failNextWrite()
  await page.keyboard.press('Enter')
  await expect(page.locator('.labs-row--removed [role=alert]')).toContainText('重试')
  await expect(page.locator('.toast')).toHaveCount(0)
  await expect(restore).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(open).toBeFocused()
  await expect(removed).toBeDisabled()
  await expect(page.locator('.labs-error')).toHaveCount(0)
})

test('an English short screen keeps the indexed action in view', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 320 })
  await page.goto('/labs')
  await page.evaluate(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.reload()
  const jump = page.getByRole('button', { name: /Available/ })
  await jump.press('Enter')
  const first = page.locator('.labs-card button').first()
  await expect(first).toBeFocused()
  await expect(first).toBeInViewport({ ratio: 1 })
})
