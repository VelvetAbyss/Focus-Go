import { expect, test, type Page } from '@playwright/test'

test.use({ reducedMotion: 'no-preference' })
async function load(page: Page, reduced = false) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.addInitScript((off) => {
    localStorage.setItem('workbench.ui.language', 'en')
    localStorage.setItem('workbench.uiAnimations.enabled', off ? 'false' : 'true')
  }, reduced)
  await page.goto('/tasks')
  await expect(page.getByPlaceholder('Add a new task...')).toBeVisible()
}
async function withTask(page: Page) {
  const id = await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const task = await tasksRepo.add({ title: 'Review artwork', status: 'doing', priority: 'high' })
    localStorage.setItem('focusgo.pendingTaskId', task.id)
    return task.id
  })
  await page.goto('/focus')
  await page.locator('.fg-linked-clock').click()
  return id
}
async function timer(page: Page) {
  return page.evaluate(async () => {
    const { focusRepo } = await import('/src/data/repositories/focusRepo.ts')
    return { timer: await focusRepo.getTimer(), sessions: await focusRepo.listSessions() }
  })
}
test('dial previews without saving, returns to task, starts one linked timer and locks during pause', async ({
  page,
}) => {
  await load(page)
  const id = await withTask(page)
  const dial = page.locator('.fg-dial svg')
  await expect(dial).toHaveAttribute('aria-valuenow', '25')
  await expect(page.locator('.fg-dial canvas')).toHaveCount(1)
  const box = await dial.boundingBox()
  if (!box) throw Error('dial missing')
  const point = (n: number) =>
    [
      box.x + box.width * (0.5 + 0.4 * Math.sin((n * Math.PI) / 30)),
      box.y + box.height * (0.5 - 0.4 * Math.cos((n * Math.PI) / 30)),
    ] as const
  await page.mouse.move(...point(25))
  await page.mouse.down()
  await page.mouse.move(...point(40), { steps: 10 })
  await expect(dial).toHaveAttribute('aria-valuenow', '40')
  expect((await timer(page)).timer?.durationMinutes).not.toBe(40)
  await page.mouse.up()
  await expect.poll(async () => (await timer(page)).timer?.durationMinutes).toBe(40)
  await page.locator('.fg-dial__center').click()
  await expect(dial).toHaveCount(0)
  await expect(page.locator('.fg-linked-clock')).toContainText('40')
  expect((await timer(page)).sessions).toHaveLength(0)
  await page.locator('.focus-zip-timer__actions').getByText('Start Focus').click()
  await expect(page.locator('.fg-linked-clock')).toBeDisabled()
  await expect
    .poll(async () => (await timer(page)).sessions)
    .toMatchObject([{ taskId: id, plannedMinutes: 40 }])
  await page.locator('.focus-zip-timer__actions').getByText('Pause', { exact: true }).click()
  await expect(page.locator('.focus-zip-timer__actions').getByLabel('Custom Duration')).toBeDisabled()
})
test('keyboard bounds and closing in reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await load(page)
  await withTask(page)
  const dial = page.locator('.fg-dial svg')
  await expect(page.locator('.fg-clock-ink')).toHaveCount(0)
  for (const [key, value] of [
    ['Home', '15'],
    ['ArrowLeft', '15'],
    ['End', '120'],
    ['ArrowDown', '115'],
  ]) {
    await dial.press(key)
    await expect(dial).toHaveAttribute('aria-valuenow', value)
  }
  await page.locator('.fg-dial__center').click()
  await expect(page.locator('.fg-linked-clock')).toContainText('115')
  await expect.poll(async () => (await timer(page)).timer?.durationMinutes).toBe(115)
})
test('paste tears on initial parse only, editing and cancellation never create tasks', async ({ page }) => {
  await load(page)
  await page.getByPlaceholder('Add a new task...').evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/plain', '明天 下午3点 核对样品 #新品 !1\n等 Danny 确认样品\n更新报价单')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  const papers = page.locator('.task-papers')
  await expect(papers.locator('.task-paper')).toHaveCount(3)
  await expect(papers).toHaveAttribute('data-splitting', 'true')
  await expect(papers).toContainText('15:00')
  await page.locator('.task-ops textarea').fill('New title\nSend invoice')
  await expect(papers.locator('.task-paper')).toHaveCount(2)
  await expect(papers.locator('.task-paper__source')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(papers).toHaveCount(0)
  expect(
    await page.evaluate(async () => (await import('/src/data/repositories/tasksRepo.ts')).tasksRepo.list()),
  ).toHaveLength(0)
})
for (const off of [false, true])
  test(
    'folding preserves edits without logging or sending' + (off ? ' with animations off' : ''),
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await load(page, off)
      await page.evaluate(async () => {
        const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
        for (const title of ['Proof', 'Delivery', 'Cartons'])
          await tasksRepo.add({ title, waitingOn: 'Danny', status: 'waiting', priority: 'high' })
        localStorage.setItem('tasks_active_tab', 'waiting')
      })
      await page.reload()
      await page.getByText('Follow up together').click()
      const draft = page.locator('.follow-letter textarea')
      const custom = (await draft.inputValue()) + '\nKeep this edit'
      await draft.fill(custom)
      await page.getByText('Fold draft', { exact: true }).click()
      const seal = page.getByRole('button', { name: 'Break seal to read draft' })
      await expect(seal).toBeEnabled()
      if (off) expect(await seal.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
      await expect(draft).toHaveAttribute('inert', '')
      await seal.click()
      await expect(draft).toBeFocused()
      await expect(draft).toHaveValue(custom)
      expect(await page.locator('.task-ops').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
        true,
      )
      const rows = await page.evaluate(async () =>
        (await import('/src/data/repositories/tasksRepo.ts')).tasksRepo.list(),
      )
      expect(rows.every((t) => !t.chasedAt?.length)).toBe(true)
    },
  )
