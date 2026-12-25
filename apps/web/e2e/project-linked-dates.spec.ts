import { expect, test, type Page } from '@playwright/test'

async function openProject(page: Page, narrow = false) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.setViewportSize(narrow ? { width: 390, height: 844 } : { width: 1500, height: 980 })
  await page.clock.install({ time: new Date('2026-12-10T04:00:00Z') })
  await page.goto('/tasks')
  await expect(page.getByPlaceholder('Add a new task...')).toBeVisible()
  const ids = await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const { projectsRepo } = await import('/src/data/repositories/projectsRepo.ts')
    const project = await projectsRepo.create({ title: 'Winter samples' })
    const row = { projectId: project.id, status: 'todo', priority: 'high' }
    const a = await tasksRepo.add({
      ...row,
      title: 'Approve print',
      dueDate: '2026-12-31',
      reminderAt: new Date('2026-12-31T15:00:00').getTime(),
    })
    const b = await tasksRepo.add({
      ...row,
      title: 'Ship samples',
      startDate: '2027-01-02',
      endDate: '2027-01-04',
      dependencyTaskIds: [a.id],
    })
    const c = await tasksRepo.add({
      ...row,
      title: 'Send invoice',
      startDate: '2027-01-04',
      endDate: '2027-01-06',
      dependencyTaskIds: [b.id],
    })
    await tasksRepo.add({
      ...row,
      title: 'Optional review',
      startDate: '2027-01-07',
      endDate: '2027-01-09',
      dependencyTaskIds: [a.id],
    })
    await tasksRepo.add({
      ...row,
      title: 'Other reminder',
      projectId: undefined,
      reminderAt: new Date('2027-01-03T15:00:00').getTime(),
    })
    return { project: project.id, a: a.id, b: b.id, c: c.id }
  })
  await page.goto('/projects/' + ids.project)
  await page.getByRole('button', { name: 'Preview linked dates' }).click()
  await expect(page.locator('.pd-plan')).toContainText('2027-01-03')
  return ids
}
async function dates(page: Page) {
  return page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    return Object.fromEntries(
      (await tasksRepo.list()).map((t) => [t.id, [t.startDate, t.endDate, t.dueDate, t.reminderAt, t.updatedAt]]),
    )
  })
}
test('preview recalculates joins and conflicts, then cancels with zero writes', async ({ page }) => {
  const { b, c } = await openProject(page)
  const original = await dates(page)
  const plan = page.locator('.pd-plan')
  await expect(plan).toContainText('Same reminder time · Other reminder')
  const ship = plan.getByRole('checkbox', { name: 'Ship samples' })
  await expect(plan.locator('[data-plan-task="' + b + '"]')).toContainText('+1d')
  await expect(plan.locator('[data-plan-task="' + c + '"]')).toContainText('2027-01-05')
  await ship.uncheck()
  await expect(plan).toContainText('Dates still overlap · Ship samples')
  await expect(plan.getByRole('button', { name: 'Reschedule 1 task' })).toBeVisible()
  await plan.getByRole('combobox').selectOption('together')
  await expect(ship).not.toBeChecked()
  await expect(plan.getByRole('checkbox', { name: 'Optional review' })).toBeChecked()
  await plan.getByRole('spinbutton').fill('5')
  await expect(plan.locator('[data-plan-task="' + c + '"]')).toContainText('2027-01-09')
  await plan.getByText('Cancel').click()
  expect(await dates(page)).toEqual(original)
})
test('confirmed edits open the right calendar month and day and undo as a group', async ({ page }) => {
  const { a, b, c } = await openProject(page)
  const original = await dates(page)
  await page.getByText('Reschedule 3 tasks').click()
  await expect(page.getByText('Rescheduled 3 tasks')).toBeVisible()
  const updated = await dates(page)
  expect(updated[a][2]).toBe('2027-01-03')
  expect(updated[b][0]).toBe('2027-01-03')
  expect(updated[c][1]).toBe('2027-01-07')
  await page.getByRole('link', { name: 'View calendar' }).click()
  await expect(page).toHaveURL(/calendar\?date=2027-01-03/)
  const selected = page.locator('[data-calendar-date="2027-01-03"].is-selected:not(.is-outside)')
  await expect(selected).toBeVisible()
  await expect(page.locator('#calendar-day-panel')).toContainText('Approve print')
  await page.getByText('Undo', { exact: true }).last().click()
  await expect.poll(async () => (await dates(page))[a][2]).toBe('2026-12-31')
  const restored = await dates(page)
  for (const id of [a, b, c]) expect(restored[id].slice(0, 4)).toEqual(original[id].slice(0, 4))
  await expect(page.locator('#calendar-day-panel')).not.toContainText('Approve print')
})
test('a concurrent edit aborts the group instead of overwriting a new schedule', async ({ page }) => {
  const { a, b, c } = await openProject(page)
  const original = await dates(page)
  await page.evaluate(async (id) => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    await tasksRepo.updateFields(id, { endDate: '2027-01-10' })
  }, b)
  await page.getByText('Reschedule 3 tasks').click()
  await expect(page.locator('.pd-plan [role=alert]')).toContainText('No tasks were moved')
  const after = await dates(page)
  expect(after[a]).toEqual(original[a])
  expect(after[c]).toEqual(original[c])
  expect(after[b][1]).toBe('2027-01-10')
})
test('phone preview preserves unchecked tasks and supports undo without leaving the project', async ({ page }) => {
  const { a, b, c } = await openProject(page, true)
  const original = await dates(page)
  const plan = page.locator('.pd-plan')
  expect(await plan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await plan.getByRole('checkbox', { name: 'Send invoice' }).uncheck()
  await plan.getByText('Reschedule 2 tasks').click()
  await expect(plan).toContainText('Rescheduled 2 tasks')
  const after = await dates(page)
  expect(after[a][2]).toBe('2027-01-03')
  expect(after[b][0]).toBe('2027-01-03')
  expect(after[c]).toEqual(original[c])
  await plan.getByText('Undo all').click()
  await expect(plan).toHaveCount(0)
  expect((await dates(page))[a][2]).toBe('2026-12-31')
})
