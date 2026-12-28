import { expect, test } from '@playwright/test'

test('task links reopen on refresh and follow browser history', async ({ page }) => {
  await page.goto('/tasks')
  await expect(page.locator('.tasks-page')).toBeVisible()

  await page.keyboard.press('ControlOrMeta+K')
  await page.locator('.command-palette__input-row input').fill('Linked task QA')
  await page.getByRole('option', { name: 'Create task “Linked task QA”', exact: true }).click()
  const card = page.locator('.task-card-shell').filter({ hasText: 'Linked task QA' })
  await expect(card).toBeVisible()
  await card.click()

  await expect(page).toHaveURL(/\/tasks\?task=[^&]+$/)
  await expect(page.locator('.task-drawer-panel')).toBeVisible()

  await page.goBack()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.locator('.task-drawer-panel')).toHaveCount(0)

  await page.goForward()
  await expect(page.locator('.task-drawer-panel')).toBeVisible()
  await page.reload()
  await expect(page.locator('.task-drawer-panel')).toBeVisible()
})

test('note links restore the selected editor through history and refresh', async ({ page }) => {
  await page.goto('/note')
  await expect(page.locator('.note-page')).toBeVisible()

  await page.getByRole('button', { name: 'New note' }).first().click()
  const editor = page.locator('.ProseMirror')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.type('First linked note')
  await expect(page.locator('.note-page-column--browser')).toContainText('First linked note')
  const firstUrl = page.url()
  expect(firstUrl).toMatch(/\/note\?note=[^&]+$/)

  await page.getByRole('button', { name: 'New note' }).first().click()
  await expect(editor).not.toContainText('First linked note')
  await editor.click()
  await page.keyboard.type('Second linked note')
  await expect(page.locator('.note-page-column--browser')).toContainText('Second linked note')
  const secondUrl = page.url()
  expect(secondUrl).not.toBe(firstUrl)

  await page.goBack()
  await expect(page).toHaveURL(firstUrl)
  await expect(editor).toContainText('First linked note')

  await page.goForward()
  await expect(page).toHaveURL(secondUrl)
  await expect(editor).toContainText('Second linked note')

  await page.reload()
  await expect(editor).toContainText('Second linked note')
})

for (const kind of ['note', 'diary'] as const) {
  test(`returning to the same ${kind} through search preserves the caret and selection`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    await page.goto('/' + kind)
    const create = kind === 'note'
      ? page.getByRole('button', { name: 'New note' }).first()
      : page.locator('.diary-page__new')
    await create.click()
    const editor = page.locator('.ProseMirror')
    await editor.fill('Seaglass')
    const preview = kind === 'note' ? '.note-page-column--browser' : '.diary-page__timeline-preview'
    await expect(page.locator(preview).first()).toContainText('Seaglass')
    const url = page.url()
    const find = async () => {
      await page.keyboard.press('ControlOrMeta+k')
      await page.locator('.command-palette input').fill('Seaglass')
      const result = page.locator(`.command-palette [data-value^="${kind}:"]`)
      await expect(result).toBeVisible()
      return result
    }
    await editor.locator('p').first().click()
    await page.keyboard.press('ControlOrMeta+ArrowLeft')
    await page.keyboard.press('ArrowRight')
    await (await find()).click()
    await expect(editor).toBeFocused()
    await page.keyboard.press('Shift+ArrowRight')
    await find()
    await page.keyboard.press('Escape')
    await expect(editor).toBeFocused()
    await page.keyboard.type('Q')
    await expect(editor).toHaveText('SQaglass')
    await expect(page).toHaveURL(url)
    await expect(page.locator(preview).first()).toContainText('SQaglass')
    await page.reload()
    await expect(editor).toHaveText('SQaglass')
  })
}

test('a failed sidebar sorting import leaves the active note editable and links usable', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  let disconnect!: () => void
  const gate = new Promise<void>(resolve => { disconnect = resolve })
  const chunk = /\/SidebarDndNav(?:\.tsx|-[\w-]+\.js)/
  const requested = page.waitForRequest(chunk)
  await page.route(chunk, async route => {
    await gate
    await route.abort('internetdisconnected')
  }, { times: 1 })
  try {
    await page.goto('/note', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'New note' }).first().click()
    const editor = page.locator('.note-editor .ProseMirror')
    await editor.fill('Offline draft')
    await requested
    const failed = page.waitForEvent('requestfailed', req => chunk.test(req.url()))
    disconnect()
    await failed
    await editor.press('ControlOrMeta+End')
    await editor.pressSequentially(' retained')
    await expect(page.locator('.note-page-column--browser')).toContainText('Offline draft retained')
    await page.locator('.focus-sidebar__nav a[href="/tasks"]').click()
    await expect(page.locator('.tasks-page')).toBeVisible()
    await page.reload()
    await expect(page.locator('.focus-sidebar__nav [aria-keyshortcuts="Space"]').first()).toBeVisible()
    await page.locator('.focus-sidebar__nav a[href="/note"]').click()
    await expect(editor).toContainText('Offline draft retained')
  } finally {
    disconnect()
  }
})
