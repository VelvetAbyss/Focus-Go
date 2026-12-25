import { expect, test, type Page } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.setViewportSize({ width: 1500, height: 980 })
  // Keep the 11th ahead of the simulated clock so the real reminder modal doesn't obscure the grid.
  await page.clock.install({ time: new Date('2026-12-08T04:00:00Z') })
  await page.goto('/tasks')
  await expect(page.getByPlaceholder('Add a new task...')).toBeVisible()
})

const tasks = (page: Page) =>
  page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    return tasksRepo.list()
  })

test('multiline paste can be corrected before a single confirmation', async ({ page }) => {
  const input = page.getByPlaceholder('Add a new task...')
  await input.evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/plain', '明天 下午3点 核对样品 #新品 !1\n等 Danny 明天 下午3点 确认提货')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  const preview = page.locator('.task-ops')
  await expect(preview).toContainText('15:00')
  expect(await tasks(page)).toHaveLength(0)
  const editor = preview.locator('textarea')
  await editor.fill((await editor.inputValue()).replace('核对样品', '复核样品'))
  await preview.getByText('Add 2 tasks').click()
  await expect(preview).toHaveCount(0)
  const rows = await tasks(page)
  expect(rows).toHaveLength(2)
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: '复核样品', priority: 'high' }),
      expect.objectContaining({ waitingOn: 'Danny', status: 'waiting' }),
    ]),
  )
})

test('command actions reschedule, focus and finish exactly the selected task', async ({ page }) => {
  const id = await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    return (
      await tasksRepo.add({ title: 'Review shipment', description: 'Oregon', status: 'todo', priority: 'high' })
    ).id
  })
  const find = async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.command-palette input').first().fill('shipment Oregon')
    await expect(page.locator('.command-task-ops')).toContainText('Review shipment')
  }
  const actions = page.locator('.command-task-ops')
  await find()
  await actions.getByText('Reschedule').click()
  await actions.locator('input').fill('2032-03-18')
  await actions.getByText('Save date').click()
  await expect(actions).toHaveCount(0)
  expect((await tasks(page))[0].dueDate).toBe('2032-03-18')
  await find()
  await actions.getByText(/Focus/).click()
  await expect(actions).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('focusgo.pendingTaskId'))).toBe(id)
  await find()
  await actions.getByText('Done', { exact: true }).click()
  await expect(actions).toHaveCount(0)
  expect((await tasks(page))[0].status).toBe('done')
})

test('calendar drag, undo, copy and multi-select use independent tasks', async ({ page }) => {
  const id = await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const d = new Date()
    const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-12'
    return (await tasksRepo.add({ title: 'Plan delivery', dueDate: day, status: 'todo', priority: 'high' })).id
  })
  await page.goto('/calendar')
  const chip = page.locator('[data-task-chip="' + id + '"]')
  const cell = (day: string) =>
    page.locator('[data-calendar-date$="-' + day + '"].calendar-month-grid__cell:not(.is-outside)')
  await expect(chip).toBeVisible()
  const drag = async () => {
    const r = await cell('14').boundingBox()
    await chip.hover()
    await page.mouse.down()
    await page.mouse.move(r!.x + r!.width / 2, r!.y + 20, { steps: 10 })
    await page.mouse.up()
  }
  await drag()
  await expect(cell('14').locator('[data-task-chip]')).toBeVisible()
  await page.getByText('Undo', { exact: true }).last().click()
  await expect(cell('12').locator('[data-task-chip]')).toBeVisible()
  await page.keyboard.down('Alt')
  await drag()
  await page.keyboard.up('Alt')
  await expect(page.locator('[data-task-chip]')).toHaveCount(2)
  await chip.click({ modifiers: ['Shift'] })
  await cell('14')
    .locator('[data-task-chip]')
    .click({ modifiers: ['Shift'] })
  await page.getByText('Reschedule · 2').click()
  await page.getByText('Move 2 tasks').click()
  await expect(page.locator('.task-ops')).toHaveCount(0)
  expect(
    (await tasks(page))
      .map((row) => row.dueDate)
      .sort()[0]
      .endsWith('-12'),
  ).toBe(false)
})

test('project overview distinguishes blocking and a three-day slip', async ({ page }) => {
  const id = await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const { projectsRepo } = await import('/src/data/repositories/projectsRepo.ts')
    const project = await projectsRepo.create({ title: 'Packaging review' })
    const first = await tasksRepo.add({
      projectId: project.id,
      title: 'Confirm sample',
      dueDate: '2030-02-10',
      status: 'todo',
      priority: 'high',
    })
    await tasksRepo.add({
      projectId: project.id,
      title: 'Print box',
      startDate: '2030-02-11',
      endDate: '2030-02-15',
      dependencyTaskIds: [first.id],
      status: 'todo',
      priority: 'high',
    })
    return project.id
  })
  await page.goto('/projects/' + id)
  const insights = page.locator('.project-insights')
  await expect(insights).toContainText('Confirm sample blocks 1')
  await expect(insights).toContainText('Start at risk')
  await insights.getByText('Owner & dependencies').click()
  await expect(page.locator('.task-ops input[type=checkbox]')).toBeDisabled()
})

test('waiting draft excludes future follow-ups and copying never logs a contact', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write', 'clipboard-read'])
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    for (const [title, dueDate] of [
      ['Sample status', '2020-03-01'],
      ['Delivery', '2040-02-12'],
    ]) {
      await tasksRepo.add({ title, waitingOn: 'Danny', dueDate, status: 'waiting', priority: 'high' })
    }
    localStorage.setItem('tasks_active_tab', 'waiting')
  })
  await page.reload()
  await page.getByText('Follow up together').click()
  const dialog = page.locator('.task-ops')
  await expect(dialog.locator('textarea')).toHaveValue(/1\. Sample status/)
  await expect(dialog.locator('textarea')).not.toHaveValue(/Delivery/)
  await dialog.getByText('Copy draft').click()
  await expect(page.getByText('Copied. No dates changed.')).toBeVisible()
  expect((await tasks(page)).every((row) => !row.chasedAt?.length)).toBe(true)
  await dialog.getByText('Log contact for 1').click()
  await expect(dialog).toHaveCount(0)
  const rows = await tasks(page)
  expect(rows.find((row) => row.title === 'Sample status').chasedAt).toHaveLength(1)
  expect(rows.find((row) => row.title === 'Delivery').dueDate).toBe('2040-02-12')
})

test('note hits stay temporary and closing find restores the original note and scroll', async ({ page }) => {
  const id = await page.evaluate(async () => {
    const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
    const original = await notesRepo.create({
      title: 'First note',
      contentMd: 'Reading position.\n\n'.repeat(125),
      collection: 'all-notes',
    })
    await notesRepo.create({
      title: 'Second note',
      contentMd: 'Reading notes.\n\n'.repeat(80) + 'MatchHere\n\nMore MATCHHERE.',
      collection: 'all-notes',
    })
    return original.id
  })
  await page.goto('/note?note=' + id)
  const surface = page.locator('.note-editor__surface')
  await expect(surface).toContainText('Reading position')
  await surface.evaluate((el) => (el.scrollTop = 520))
  const query = page.getByPlaceholder('Search title, content, or tag')
  await query.fill('matchhere')
  await page.getByRole('button', { name: 'Second note', exact: true }).click()
  const bar = page.locator('.note-find-bar')
  await expect(bar).toContainText('1 / 2')
  await expect(surface.locator('.note-hit')).toHaveCount(2)
  await expect(bar.locator('input')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(bar).toContainText('2 / 2')
  await bar.getByLabel('Close find in note').click()
  await expect(surface).toContainText('Reading position')
  await expect.poll(() => surface.evaluate((el) => el.scrollTop)).toBe(520)
  await expect(bar).toHaveCount(0)
})

test('calendar box selection, resizing with a linked reminder, completion and undo', async ({ page }) => {
  const id = await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const d = new Date()
    const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-'
    const first = await tasksRepo.add({
      title: 'Check print',
      dueDate: key + '11',
      reminderAt: new Date(key + '11T15:30:00').getTime(),
      status: 'todo',
      priority: 'high',
    })
    await tasksRepo.add({ title: 'Ship box', dueDate: key + '11', status: 'todo', priority: 'high' })
    return first.id
  })
  await page.goto('/calendar')
  const cell = (day: string) =>
    page.locator('[data-calendar-date$="-' + day + '"].calendar-month-grid__cell:not(.is-outside)')
  const first = cell('11').locator('[data-task-chip="' + id + '"]')
  await expect(first).toBeVisible()
  await cell('11')
    .locator('.calendar-grid-day')
    .hover({ position: { x: 6, y: 9 } })
  const box = await cell('11').boundingBox()
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width - 3, box!.y + box!.height - 4, { steps: 12 })
  await expect(page.locator('[data-task-chip].is-in-box')).toHaveCount(2)
  await page.mouse.up()
  await expect(page.locator('.calendar-selection')).toContainText('Reschedule · 2')
  await page.locator('.calendar-selection').getByText('Cancel').click()
  const target = await cell('13').boundingBox()
  await first.locator('[data-edge=end]').hover()
  await page.mouse.down()
  await page.mouse.move(target!.x + 20, target!.y + 20, { steps: 12 })
  await page.mouse.up()
  await expect(cell('13').locator('[data-task-chip="' + id + '"]')).toBeVisible()
  const task = (await tasks(page)).find((row) => row.id === id)
  expect(task.dueDate.endsWith('-13')).toBe(true)
  expect(new Date(task.reminderAt).getDate()).toBe(13)
  await cell('13')
    .locator('.calendar-grid-day')
    .click({ position: { x: 5, y: 8 } })
  await page.getByRole('button', { name: 'Check print · Done' }).click()
  await expect.poll(async () => (await tasks(page)).find((row) => row.id === id).status).toBe('done')
  await page.getByText('Undo', { exact: true }).last().click()
  await expect.poll(async () => (await tasks(page)).find((row) => row.id === id).status).toBe('todo')
})

test('filtered task actions retain their target across pointer movement', async ({ page }) => {
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    for (const title of ['Review proof', 'Confirm price'])
      await tasksRepo.add({ title, waitingOn: 'Danny', status: 'waiting', priority: 'high' })
    await tasksRepo.add({ title: 'Danny invoice', status: 'todo', priority: 'high' })
  })
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.locator('.command-palette input').first()
  await input.fill('Danny 等待')
  const choices = page.locator('.command-hit>button')
  await expect(choices).toHaveCount(2)
  await choices.first().click()
  const label = await choices.first().getAttribute('aria-label')
  await choices.last().hover()
  const ops = page.locator('.command-task-ops')
  await expect(ops).toContainText(label!.replace('Actions · ', ''))
  await ops.getByText('Done', { exact: true }).click()
  await expect(ops).toHaveCount(0)
  expect((await tasks(page)).filter((row) => row.status === 'done').map((row) => row.title)).toEqual([
    label!.replace('Actions · ', ''),
  ])
})
