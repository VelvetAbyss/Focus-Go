import { expect, test, type Page } from '@playwright/test'

test.use({ timezoneId: 'Asia/Shanghai' })
test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.addInitScript(() => {
    localStorage.setItem('workbench.ui.language', 'en')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => {
        if (sessionStorage.getItem('deny')) throw new Error('Permission denied')
        sessionStorage.setItem('copied', text)
      },
    } })
  })
  await page.clock.setFixedTime(new Date('2026-12-29T23:00:00+08:00'))
  await page.goto('/tasks')
  await expect(page.getByPlaceholder('Add a new task...')).toBeVisible()
})

async function seedReports(page: Page) {
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const { projectsRepo } = await import('/src/data/repositories/projectsRepo.ts')
    for (const name of ['North', 'South', 'East', 'West', '']) {
      const projectId = name ? (await projectsRepo.create({ title: name })).id : undefined
      const title = name ? name + ' brief' : 'Private'
      const task = await tasksRepo.add({ title, projectId, priority: null, status: 'doing' })
      const steps = ['Proof', 'Pricing', 'Delivery'].map((step, i) => ({ id: step, type: 'subtask',
        subtaskId: step, subtaskTitle: title + ' ' + step, message: '子任务已完成', subtaskDone: true,
        createdAt: new Date(2026, 11, 23 + i, 9).getTime() }))
      await tasksRepo.update({ ...task, status: 'done', activityLogs: [...steps, {
        id: 'close', type: 'status', message: '状态变更为已完成', createdAt: new Date(2026, 11, 28, 9).getTime(),
      }] })
    }
  })
}

test('recap separates weeks, scopes the clipboard to any selected project, and restores focus', async ({ page }) => {
  await seedReports(page)
  await page.goto('/')
  await page.locator('[data-widget="task-progress-summary"] > button').click()
  const card = page.locator('.widget-detail--task-progress-summary .recap-card')
  await expect(card.locator('.recap-grid .is-filled')).toHaveCount(5)
  await card.getByRole('button', { name: 'Previous period' }).click()
  await expect(card.locator('.recap-grid .is-filled')).toHaveCount(0)
  await card.getByText('In progress: 5 · View details →').click()
  await expect(card).toContainText('12/23')
  await card.locator('.recap-card__copy').click()
  const modal = page.locator('.report-preview')
  await expect(modal.getByRole('checkbox')).toHaveCount(5)
  await modal.getByText('Clear', { exact: true }).click()
  const copy = modal.getByRole('button', { name: 'Copy preview' })
  await expect(copy).toBeDisabled()
  await modal.getByText('West', { exact: true }).click()
  const text = await modal.locator('textarea').inputValue()
  expect(text).toContain('Projects: 1 · In progress: 1 · Tasks completed: 0 · Subtasks: 3')
  expect(text).toContain('West brief Proof · 12/23')
  expect(text).not.toMatch(/East|North|South|Private/)
  await copy.click()
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe(text)
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(card.locator('.recap-card__copy')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(card).not.toBeVisible()
})

test('review shows progress and selects just the preview on clipboard refusal', async ({ page }) => {
  await seedReports(page)
  await page.reload()
  await page.getByRole('tab', { name: 'Analytics' }).click()
  await page.getByRole('button', { name: 'Previous period' }).click()
  await expect(page.locator('.flow-review')).toContainText('Proof 12/23')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Copy by project' }).click()
  await page.evaluate(() => sessionStorage.setItem('deny', '1'))
  const modal = page.locator('.report-preview')
  await modal.getByText('Clear', { exact: true }).click()
  await modal.getByText('Unassigned', { exact: true }).click()
  await modal.getByRole('button', { name: 'Copy preview' }).click()
  await expect(modal.getByRole('status')).toContainText('manually')
  expect(await modal.locator('textarea').evaluate(el =>
    el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.includes('Private') && !el.value.includes('North'))).toBe(true)
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('contact in New York skips New Year, keeps draft local, and supports early alert and undo', async ({ page }) => {
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    await tasksRepo.add({ title: 'Check samples', waitingOn: 'Ana', status: 'waiting', priority: null })
    localStorage.setItem('tasks_active_tab', 'waiting')
  })
  await page.reload()
  await page.getByText('Schedule follow-up', { exact: true }).click()
  const dialog = page.locator('.follow-together')
  await dialog.locator('select').selectOption({ label: 'New York, United States' })
  await expect(dialog).toContainText('2027-01-04 09:00')
  await expect(dialog).toContainText('2027-01-04 22:00')
  await expect(dialog).toContainText("New Year's Day")
  await dialog.getByText('Copy draft').click()
  const read = () => page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    return (await tasksRepo.list())[0]
  })
  expect((await read()).reminderAt).toBeUndefined()
  await dialog.locator('.follow-next__early input').check()
  await dialog.getByText('Log contact for 1').click()
  await expect(dialog).toHaveCount(0)
  expect(await read()).toMatchObject({ dueDate: '2027-01-04', reminderAt: Date.parse('2027-01-04T10:00Z') })
  await page.getByText('Undo', { exact: true }).last().click()
  await expect.poll(async () => (await read()).reminderAt).toBeUndefined()
  expect((await read()).chasedAt?.length ?? 0).toBe(0)
})

test('narrow follow-up keeps confirmation available through copy failure, retry and repeat', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    for (const title of ['Confirm samples', 'Update schedule', 'Send photos']) {
      await tasksRepo.add({ title, waitingOn: 'Ana', status: 'waiting', priority: null })
    }
    sessionStorage.setItem('deny', '1')
    localStorage.setItem('tasks_active_tab', 'waiting')
  })
  await page.reload()
  await page.getByText('Follow up together', { exact: true }).click()
  const panel = page.locator('.follow-panel')
  const copy = panel.getByRole('button', { name: 'Copy draft' })
  const log = panel.getByRole('button', { name: 'Log contact for 3' })
  await panel.getByText('Fold draft').click()
  await copy.click()
  await expect(panel.getByRole('alert')).toContainText('manually')
  await expect.poll(() => panel.locator('textarea').evaluate(el =>
    el.selectionStart === 0 && el.selectionEnd === el.value.length && !!el.value)).toBe(true)

  await page.evaluate(() => sessionStorage.removeItem('deny'))
  await copy.click()
  await copy.click()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(panel.getByRole('status')).toContainText('Copied. No dates changed.')
  await expect(page.locator('.toast')).toHaveCount(0)
  await expect(log).toBeInViewport()
  expect(await log.evaluate(el => {
    const box = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })).toBe(true)
  await log.click()
  await expect(panel).toHaveCount(0)
  await page.getByText('Undo', { exact: true }).last().click()
  await expect.poll(() => page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    return (await tasksRepo.list()).map(task => task.chasedAt?.length ?? 0)
  })).toEqual([0, 0, 0])
})
