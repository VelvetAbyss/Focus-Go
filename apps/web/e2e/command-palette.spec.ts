import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ json: null }))
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.goto('/')
  await expect(page.locator('.adaptive-widget')).toHaveCount(5)
})

test('search navigates before creating tasks, traps focus and restores the triggering control', async ({ page }) => {
  const trigger = page.locator('.focus-sidebar__search')
  const input = page.locator('.command-palette input')
  await trigger.click()
  await expect(input).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('.command-palette__close')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()

  await page.keyboard.press('ControlOrMeta+k')
  await input.fill('tasks')
  await expect(page.locator('.command-palette__item--create')).toBeVisible()
  await expect(page.locator('.command-palette [data-selected=true]')).toHaveText('Open Tasks')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.locator('.command-palette')).toHaveCount(0)
})

test('keyboard search opens above a task and Escape returns to the same drawer', async ({ page }) => {
  await page.goto('/tasks')
  const composer = page.getByPlaceholder('Add a new task...')
  await expect(composer).toBeVisible()
  await page.keyboard.press('n')
  await expect(composer).toBeFocused()
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.locator('.command-palette input')
  await input.fill('Review my draft')
  await page.locator('.command-palette__item--create').click()
  await page.locator('.task-card-shell').filter({ hasText: 'Review my draft' }).click()
  const drawer = page.locator('.task-drawer-panel')
  const close = drawer.getByRole('button', { name: 'Close', exact: true }).first()
  await close.focus()
  const url = page.url()
  await page.keyboard.press('ControlOrMeta+k')
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(close).toBeFocused()
  await expect(drawer).toHaveAttribute('data-focusgo-dialog-open', 'true')
  await expect(page).toHaveURL(url)
})

test('phone search keeps long text contained and ignores composition and repeated Enter', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const trigger = page.getByRole('button', { name: 'Search and commands' })
  await trigger.click()
  const input = page.locator('.command-palette input')
  await input.fill('中文输入法'.repeat(30))
  await expect(page.locator('.command-palette__item--create')).toBeVisible()
  await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true })
  await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true, bubbles: true })
  await expect(input).toBeFocused()
  expect(await page.locator('.command-palette__list').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await page.locator('.command-palette__close').click()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(input).toHaveValue('')
  await input.fill('Plan the launch tomorrow')
  await expect(page.locator('.command-palette__item--create')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByText('Plan the launch', { exact: false }).first()).toBeVisible()
})

test('applies another tab’s language change with the translated interface', async ({ page }) => {
  const trigger = page.locator('.focus-sidebar__search')
  await expect(trigger).toHaveAccessibleName('Search')
  await page.evaluate(() => {
    const key = 'workbench.ui.language'
    localStorage.setItem(key, 'zh')
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'zh' }))
  })
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh')
  await expect(trigger).toHaveAccessibleName('搜索与命令')
})

test('an active timer survives page switches, a new tab, refresh shortcuts and pauses', async ({ page, context }) => {
  const mode = page.locator('.sidebar-timer-mini__mode-select')
  await mode.selectOption('sprint')
  await expect(page.locator('.sidebar-timer-mini__time-text')).toHaveText('15:00')
  await page.locator('.sidebar-timer-mini__toggle, .sidebar-timer-mini .sidebar-tool__play').click()
  await expect(mode).toBeDisabled()
  // The mode locks immediately. Wait for the durable timer before a full navigation.
  await expect(page.locator('.sidebar-timer-mini.is-running')).toBeVisible()
  await page.goto('/focus')
  await expect(page.locator('.focus-zip-timer')).toBeVisible()
  await expect(mode).toBeDisabled()
  await page.locator('body').dispatchEvent('keydown', { key: 'r', code: 'KeyR', metaKey: true, bubbles: true })
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.locator('.adaptive-widget')).toHaveCount(5)
  await other.close()
  await page.bringToFront()
  await page.reload()
  const controls = page.locator('.focus-zip-timer__actions')
  await expect(controls.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(controls.getByRole('button', { name: 'Reset', exact: true })).toBeVisible()
  await expect(mode).toBeDisabled()
  await page.locator('.sidebar-timer-mini .sidebar-tool__play').click()
  await expect(page.locator('.sidebar-timer-mini.is-paused')).toBeVisible()
  await expect(mode).toBeDisabled()
  await expect(controls.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
  await page.keyboard.press('r')
  await expect(mode).toBeEnabled()
})

test('Enter on Close never runs the highlighted Create task command', async ({ page }) => {
  const trigger = page.locator('.focus-sidebar__search')
  await trigger.click()
  await page.locator('.command-palette input').fill('Unmatched draft')
  await expect(page.locator('.command-palette__empty')).toHaveText('No matches')
  await expect(page.locator('.command-palette__item--create')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('Tab')
  await expect(page.locator('.command-palette__close')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(trigger).toBeFocused()
  await expect(page).toHaveURL('/')
  const tasks = await page.evaluate(async () => (await import('/src/data/repositories/tasksRepo.ts')).tasksRepo.list())
  expect(tasks).toHaveLength(0)
})

test('keyboard task actions target the focused row and Escape cancels just the date editor', async ({ page }) => {
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    for (const title of ['Route north', 'Route south']) {
      await tasksRepo.add({ title, status: 'todo', priority: 'high', dueDate: '2030-03-12' })
    }
  })
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.command-palette input').fill('Route')
  const more = page.locator('.command-hit > button')
  await expect(more).toHaveCount(2)
  const second = await page.locator('.command-hit [cmdk-item] span').nth(1).innerText()
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await expect(more.nth(1)).toBeFocused()
  await page.keyboard.press('Enter')
  const ops = page.getByRole('group', { name: second, exact: true })
  const move = ops.getByRole('button', { name: 'Reschedule' })
  await expect(move).toBeFocused()
  await page.keyboard.press('Enter')
  const date = ops.getByLabel('New date')
  await expect(date).toBeFocused()
  await date.fill('2031-06-26')
  await page.keyboard.press('Escape')
  await expect(move).toBeFocused()
  await expect(date).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.command-palette')).toHaveCount(0)
  const rows = await page.evaluate(async () => (await import('/src/data/repositories/tasksRepo.ts')).tasksRepo.list())
  expect(rows.map(row => row.dueDate)).toEqual(['2030-03-12', '2030-03-12'])
})

test('a task result adds just one history step and Back dismisses its drawer', async ({ page }) => {
  await page.goto('/tasks')
  await page.locator('#tasks-view-list').click()
  await expect(page.locator('.tasks-page')).toHaveAttribute('data-view', 'list')
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    await tasksRepo.add({ title: 'Return journey', status: 'todo', priority: 'high' })
  })
  await page.reload()
  await expect(page.locator('.tasks-page')).toBeVisible()
  const start = page.url()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.command-palette input').fill('Return journey')
  await page.locator('.command-hit [cmdk-item]').click()
  await expect(page.locator('.task-drawer-panel')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(start)
  await expect(page.locator('.task-drawer-panel')).toBeHidden()
})

for (const kind of ['note', 'diary'] as const) {
  test(`an open search picks up a delayed ${kind} save without another keystroke`, async ({ page }) => {
    await page.goto('/' + kind)
    const create = kind === 'note' ? page.getByRole('button', { name: 'New note' }).first() : page.locator('.diary-page__new')
    await create.click()
    const editor = page.locator('.ProseMirror')
    await expect(editor).toBeVisible()
    await page.evaluate(async type => {
      const repo = type === 'note'
        ? (await import('/src/data/repositories/notesRepo.ts')).notesRepo
        : (await import('/src/data/repositories/diaryRepo.ts')).diaryRepo
      const update = repo.update.bind(repo)
      const release = new Promise<void>(resolve => window.addEventListener('release-editor-save', () => resolve(), { once: true }))
      repo.update = async (...args) => {
        await release
        return update(...args)
      }
    }, kind)
    await editor.fill('Seaglass')
    await page.keyboard.press('ControlOrMeta+k')
    const input = page.locator('.command-palette input')
    await input.fill('Seaglass')
    const result = page.locator(`.command-palette [data-value^="${kind}:"]`)
    await expect(page.locator('.command-palette__item--create')).toBeVisible()
    await expect(result).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('release-editor-save')))
    await expect(result).toHaveCount(1)
    await expect(input).toHaveValue('Seaglass')
    await expect(input).toBeFocused()
    await result.click()
    await expect(editor).toBeFocused()
    await expect(editor).toContainText('Seaglass')
  })
}

for (const kind of ['note', 'diary'] as const) {
  for (const removed of [false, true]) {
    test(`an open search follows a ${kind} conflict after a peer ${removed ? 'deletion' : 'edit'}`, async ({ page }) => {
      await page.goto('/' + kind)
      const create = kind === 'note' ? page.getByRole('button', { name: 'New note' }).first() : page.locator('.diary-page__new')
      await create.click()
      const editor = page.locator('.ProseMirror')
      await editor.fill('Lagoon Seed')
      const read = () => page.evaluate(async type => {
        const { db } = await import('/src/data/db/index.ts')
        const rows = await (type === 'note' ? db.notes : db.diaryEntries).toArray()
        return rows.map(row => ({ id: row.id, text: row.contentMd, removed: !!row.deletedAt }))
      }, kind)
      await expect.poll(async () => (await read()).some(row => row.text === 'Lagoon Seed')).toBe(true)
      const original = (await read()).find(row => row.text === 'Lagoon Seed')!
      // Commit another edit between the palette snapshot and the debounced local write.
      await page.evaluate(async ({ kind, removed }) => {
        const release = new Promise<void>(resolve => window.addEventListener('allow-write', () => resolve(), { once: true }))
        if (kind === 'note') {
          const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
          const update = notesRepo.update.bind(notesRepo)
          notesRepo.update = async (id, patch) => {
            await release
            notesRepo.update = update
            if (removed) await notesRepo.softDelete(id)
            else await update(id, { title: 'Lagoon Peer', contentMd: 'Lagoon Peer' })
            return update(id, patch)
          }
        } else {
          const { diaryRepo } = await import('/src/data/repositories/diaryRepo.ts')
          const update = diaryRepo.update.bind(diaryRepo)
          diaryRepo.update = async (entry, guard) => {
            await release
            diaryRepo.update = update
            if (removed) await diaryRepo.softDeleteById(entry.id)
            else await update({ ...entry, contentMd: 'Lagoon Peer', contentJson: null })
            return update(entry, guard)
          }
        }
      }, { kind, removed })
      await editor.fill('Lagoon Mine')
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.press('ControlOrMeta+k')
      const input = page.locator('.command-palette input')
      await input.fill('Lagoon')
      const results = page.locator(`.command-palette [data-value^="${kind}:"]`)
      await expect(results).toContainText('Lagoon Seed')
      await page.evaluate(() => window.dispatchEvent(new Event('allow-write')))
      await expect(results.filter({ hasText: 'Lagoon Mine' })).toHaveCount(1)
      await expect(results.filter({ hasText: 'Lagoon Mine' })).toContainText('Saved copy')
      await expect(results.filter({ hasText: 'Lagoon Peer' })).toHaveCount(removed ? 0 : 1)
      await expect(results.filter({ hasText: 'Lagoon Seed' })).toHaveCount(0)
      await expect(input).toBeFocused()
      await expect.poll(() => new URL(page.url()).searchParams.get(kind === 'note' ? 'note' : 'entry'))
        .toBe((await read()).find(row => row.text === 'Lagoon Mine')!.id)
      await page.keyboard.press('Escape')
      await expect(editor).toBeFocused()
      await page.keyboard.type('X')
      await expect(editor).toHaveText('Lagoon MiXe')
      await expect.poll(async () => (await read()).some(row => row.text === 'Lagoon MiXe')).toBe(true)
      const stored = await read()
      expect(stored).toHaveLength(2)
      expect(stored.find(row => row.id === original.id)).toMatchObject(removed ? { removed: true } : { text: 'Lagoon Peer' })
    })
  }
}

test('partial results allow retry without losing the search or offering a duplicate task', async ({ page }) => {
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    await tasksRepo.add({ title: 'Retry route', status: 'todo', priority: 'high' })
    const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
    const list = notesRepo.list
    notesRepo.list = async () => { throw new Error('Temporary read failure') }
    window.addEventListener('restore-index', () => { notesRepo.list = list }, { once: true })
  })
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.locator('.command-palette input')
  await input.fill('Retry route')
  const retry = page.locator('.command-palette__status button')
  await expect(retry).toBeVisible()
  await expect(page.locator('.command-palette__item--create')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('restore-index')))
  await retry.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Retry route')
  await expect(page.locator('.command-hit [data-selected=true]')).toHaveText('Retry route')
  await expect(retry).toHaveCount(0)
})

test('Back keeps an unsaved task title available until the failed write is retried', async ({ page }) => {
  await page.goto('/tasks')
  await page.locator('#tasks-view-board').click()
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.locator('.command-palette__input-row input')
  await input.fill('Save retry example')
  await page.locator('.command-palette__item--create').click()
  await page.locator('.task-card-shell').filter({ hasText: 'Save retry example' }).click()
  const title = page.locator('.task-detail-title-input')
  await expect(title).toHaveValue('Save retry example')
  const url = page.url()
  await page.evaluate(async () => {
    const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
    const { emitTasksChanged } = await import('/src/features/tasks/taskSync.ts')
    const write = tasksRepo.updateFields
    const list = tasksRepo.list
    tasksRepo.updateFields = async () => { throw new Error('Local write failed') }
    window.addEventListener('refresh-missing-row', () => {
      tasksRepo.list = async () => []
      emitTasksChanged('refresh-missing-row')
    }, { once: true })
    window.addEventListener('restore-storage', () => {
      tasksRepo.updateFields = write
      tasksRepo.list = list
    }, { once: true })
  })
  await title.fill('Keep these edits')
  const alert = page.locator('.task-detail-save-error')
  await expect(alert).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('refresh-missing-row')))
  await expect(page.locator('.task-card-shell')).toHaveCount(0)
  await expect(title).toHaveValue('Keep these edits')
  await expect(alert).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(title).toHaveValue('Keep these edits')
  await page.keyboard.press('ControlOrMeta+k')
  await input.fill('Open Calendar')
  await page.getByRole('option', { name: 'Open Calendar', exact: true }).click()
  await expect(page).toHaveURL(url)
  await expect(title).toHaveValue('Keep these edits')
  await page.evaluate(() => window.dispatchEvent(new Event('restore-storage')))
  await alert.getByRole('button').last().click()
  await expect(alert).toBeHidden()
  await page.goBack()
  await expect(title).toBeHidden()
  await page.goForward()
  await expect(title).toHaveValue('Keep these edits')
})

test('a delayed timer cannot turn Enter into a task, and a failed pause can be retried', async ({ page }) => {
  const menu = page.locator('.command-palette')
  await page.keyboard.press('ControlOrMeta+k')
  await menu.locator('[data-value="do:focus-start"]').click()
  await expect(page.locator('.sidebar-timer-mini.is-running')).toBeVisible()
  await page.evaluate(async () => {
    const { focusRepo } = await import('/src/data/repositories/focusRepo.ts')
    const read = focusRepo.get.bind(focusRepo)
    const wait = new Promise<void>(resolve => window.addEventListener('release-read', () => resolve(), { once: true }))
    focusRepo.get = async () => { await wait; return read() }
    const update = focusRepo.updateTimer.bind(focusRepo)
    focusRepo.updateTimer = async snapshot => {
      focusRepo.updateTimer = update
      throw new Error('Simulated write error for ' + snapshot.status)
    }
  })
  await page.keyboard.press('ControlOrMeta+k')
  const input = menu.locator('input')
  await input.fill('Pause focus')
  await expect(menu.getByRole('status')).toBeVisible()
  await input.press('Enter')
  await expect(menu.locator('.command-palette__item--create')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
  const pause = menu.locator('[data-value="do:focus-pause"]')
  await expect(pause).toHaveAttribute('data-selected', 'true')
  await input.press('Enter')
  await expect(menu.getByRole('alert')).toBeVisible()
  await expect(input).toHaveValue('Pause focus')
  await pause.click()
  await expect(menu).toBeHidden()
  await expect(page.locator('.sidebar-timer-mini.is-paused')).toBeVisible()
})

test('a break without pay settings stays available after local storage rejects Stop', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('focusgo.salary', JSON.stringify({ activeBreakStartAt: Date.now() - 65000 }))
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key !== 'focusgo.salary') return set.call(this, key, value)
      Storage.prototype.setItem = set
      throw new DOMException('Test write failure', 'QuotaExceededError')
    }
  })
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.locator('.command-palette')
  const end = menu.locator('[data-value="do:break-stop"]')
  await end.click()
  await expect(menu.getByRole('alert')).toBeVisible()
  await end.click()
  await expect(menu).toBeHidden()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('focusgo.salary')!))
  expect(saved.activeBreakStartAt).toBeNull()
  expect(saved.breaks).toHaveLength(1)
})
