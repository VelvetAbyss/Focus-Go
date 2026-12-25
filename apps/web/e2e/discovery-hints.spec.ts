import { test, expect, type Page } from '@playwright/test'

const HINT_KEY = 'focusgo.discovery.hint.task-detail.v1'

const openTips = async (page: Page) => {
  const help = page.locator('.tasks-page .task-inline-help')
  await help.locator('summary').click()
  return help
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.goto('/tasks')
  await expect(page.locator('.tasks-page')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+K')
  await page.locator('.command-palette__input-row input').fill('Explore task tips')
  await page.getByRole('option', { name: 'Create task “Explore task tips”', exact: true }).click()
  await expect(page.locator('.task-card-shell').filter({ hasText: 'Explore task tips' })).toBeVisible()
})

test('dismiss advances to the next tip and leaves no empty disclosure after reload', async ({ page }) => {
  const help = await openTips(page)
  await expect(help).toContainText('Tap a task')
  const dismiss = help.getByRole('button', { name: 'Dismiss hint' })
  await dismiss.focus()
  await page.keyboard.press('Enter')
  await expect(help).toContainText('Switch to the Analytics tab')
  await expect(dismiss).toBeFocused()
  await dismiss.click()
  await expect(help).toBeHidden()
  await page.reload()
  await expect(page.locator('.task-card-shell')).toBeVisible()
  await expect(help).toBeHidden()
})

test('dismissed tips persist across reload with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const help = await openTips(page)
  await help.getByRole('button', { name: 'Dismiss hint' }).click()
  await expect(help.locator('.discovery-hint__text')).toHaveCSS('animation-name', 'none')
  await page.reload()
  await openTips(page)
  await expect(help).toContainText('Switch to the Analytics tab')
  expect(await page.evaluate(key => localStorage.getItem(key), HINT_KEY)).toBe('1')
})

test('Settings reset restores the first task tip', async ({ page }) => {
  const help = await openTips(page)
  await help.getByRole('button', { name: 'Dismiss hint' }).click()
  await expect(help).toContainText('Switch to the Analytics tab')
  await page.goto('/workspace/settings')
  await page.locator('.settings-nav [id$="trigger-experience"]').click()
  await page.getByRole('button', { name: 'Reset hints' }).click()
  await expect(page.getByText(/Hints reset/)).toBeVisible()
  expect(await page.evaluate(key => localStorage.getItem(key), HINT_KEY)).toBeNull()
  await page.goto('/tasks')
  await openTips(page)
  await expect(help).toContainText('Tap a task')
})
