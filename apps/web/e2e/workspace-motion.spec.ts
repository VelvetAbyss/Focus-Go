import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue()
    return route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
})

test('short dashboard summaries keep entire number and label lines visible', async ({ page }) => {
  await page.setViewportSize({ width: 812, height: 375 })
  await page.goto('/')
  const cards = page.locator('.widget-glance')
  await expect(cards).toHaveCount(5)
  await expect(page.locator('[data-widget=tasks] .widget-glance__value')).toHaveText('0')
  for (const [width, height] of [[812, 375], [812, 368], [844, 390], [320, 568]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => cards.evaluateAll(nodes => {
      const labels = nodes.flatMap(el => Array.from(el.querySelectorAll<HTMLElement>(
        '.widget-glance__heading > span, .widget-glance__value, .widget-glance__detail',
      )))
      return labels.filter(el => el.clientHeight + 1 < parseFloat(getComputedStyle(el).lineHeight)
        || el.scrollWidth > el.clientWidth + 1).map(el => el.textContent)
    }), { message: `clipped summaries at ${width} × ${height}` }).toEqual([])
  }
  const clock = cards.filter({ hasText: 'World clock' })
  await clock.click()
  await expect(page.locator('.widget-detail')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(clock).toBeFocused()
})

test('weather retries with device coordinates and marks stale temperatures after a failed refresh', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 30.2936, longitude: 120.1614 })
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls: URL[] = []
  await page.route('https://api.open-meteo.com/v1/forecast?**', route => {
    calls.push(new URL(route.request().url()))
    if (calls.length !== 2) return route.fulfill({ status: 503, json: {} })
    return route.fulfill({ json: {
      current: { time: '2026-12-21T13:20', temperature_2m: 13, weather_code: 1, is_day: 1 },
      daily: { time: ['2026-12-21', '2026-12-22', '2026-12-23'], weather_code: [1, 61, 2],
        temperature_2m_max: [15, 17, 18], temperature_2m_min: [10, 11, 12] },
    } })
  })
  await page.goto('/')
  const card = page.locator('.weather-card')
  const refresh = card.locator('.weather-card__refresh')
  await expect(refresh).toHaveText('Retry')
  await expect(card).not.toContainText('Loading')
  await expect(card.locator('.weather-card__temp-value')).toHaveCount(0)
  await refresh.click()
  await expect(card.locator('.weather-card__city')).toHaveText('Current location')
  await expect(card.locator('.weather-card__temp-value')).toHaveText('13')
  const days = card.getByRole('tab')
  await expect(days).toHaveCount(3)
  expect(await days.evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
  await refresh.click()
  await expect(card.getByRole('status')).toContainText('last forecast')
  await expect(card.locator('.weather-card__temp-value')).toHaveText('13')
  expect(calls).toHaveLength(3)
  for (const url of calls) {
    expect(url.searchParams.get('latitude')).toBe('30.2936')
    expect(url.searchParams.get('longitude')).toBe('120.1614')
  }
})

test('compact notes keep pins editable and leave scenery, paging and undo reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const stack = page.locator('#fg-notes-paper-stack')
  const text = page.locator('#fg-notes-note-text')
  const pin = page.locator('.loose-note[data-attachment="pinned"]')
  await stack.click()
  await text.fill('Pinned draft')
  await page.locator('#fg-notes-placement-action').click()
  await expect(pin).toBeVisible()
  const scene = page.locator('.dash-scene-picker')
  for (const [width, height] of [[1280, 768], [320, 568], [568, 320]]) {
    await page.setViewportSize({ width, height })
    await expect(pin).toBeHidden()
    await expect.poll(() => scene.evaluate(el => {
      const r = el.getBoundingClientRect()
      return [.15, .5, .85].every(n => el.contains(document.elementFromPoint(r.left + n * r.width, r.top + .5 * r.height)))
    })).toBe(true)
    await scene.click()
    await expect(page.locator('.dash-scene-options')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(scene).toBeFocused()
  }
  await stack.click()
  await expect(text).toHaveValue('Pinned draft')
  await text.fill('Edited on phone')
  await page.locator('#fg-notes-add-note').click()
  await text.fill('On the stack')
  await page.locator('#fg-notes-prev-note').click()
  await expect(text).toHaveValue('Edited on phone')
  await page.locator('#fg-notes-next-note').click()
  await page.locator('#fg-notes-archive-note').click()
  await page.locator('#fg-notes-undo').click()
  await expect(text).toHaveValue('On the stack')
  await page.keyboard.press('Escape')
  await expect(stack).toBeFocused()
  await page.setViewportSize({ width: 1600, height: 900 })
  await expect(pin).toBeVisible()
  await expect(pin).toContainText('Edited on phone')
})

test('small diary keeps a writable surface and saves an immediate return to the list', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/diary')
  await page.locator('.diary-page__new').click()
  const editor = page.locator('.diary-page .ProseMirror')
  await expect(editor).toBeInViewport()
  const toolbar = page.locator('.diary-editor .tiptap-toolbar')
  await expect(toolbar).toBeInViewport({ ratio: 0.95 })
  expect((await toolbar.boundingBox())!.width).toBeGreaterThan(240)
  await expect(toolbar.locator('button').first()).toBeInViewport()
  expect((await page.locator('.diary-page__editor-pane').boundingBox())!.height).toBeGreaterThan(300)
  await editor.fill('A final line before going back')
  await page.locator('.diary-page__back').click()
  const entry = page.locator('.diary-page__entry-card [data-entry-id]').first()
  await expect(entry).toBeFocused()
  await expect(entry).toContainText('A final line before going back')
  await entry.click()
  await expect(editor).toContainText('A final line before going back')
  await page.reload()
  await expect(editor).toContainText('A final line before going back')
  await page.setViewportSize({ width: 1024, height: 720 })
  await expect(editor).toBeInViewport()
  await expect(entry).toBeInViewport()
})

test('mobile navigation and calendar dismiss without tabbing into a hidden panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/calendar')
  const trigger = page.locator('.focus-shell__mobile-bar [aria-controls]')
  await trigger.click()
  await expect(page.locator('.focus-shell__nav-close')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page.locator('#workspace-navigation')).toBeHidden()
  for (const id of ['calendar-subscriptions', 'calendar-day-panel']) {
    const open = page.locator(`[aria-controls="${id}"]`)
    const drawer = page.locator('#' + id)
    await expect(drawer).toHaveJSProperty('inert', true)
    await open.click()
    await expect(drawer.locator('.calendar-v2__drawer-close')).toBeFocused()
    await expect(page.locator('.calendar-v2__main')).toHaveJSProperty('inert', true)
    if (id === 'calendar-subscriptions') await page.keyboard.press('Escape')
    else await page.locator('.calendar-v2__backdrop').click({ position: { x: 6, y: 120 } })
    await expect(open).toBeFocused()
    await expect(drawer).toHaveJSProperty('inert', true)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.calendar-v2__drawer[inert]')).toHaveCount(0)
  await expect(page.locator('.calendar-v2__drawer')).toHaveCount(2)
})

test('calendar day panel has one surface and keeps its spacing on desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1640, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/calendar')
  const drawer = page.locator('#calendar-day-panel')
  const panel = drawer.locator('.calendar-side-panel')
  const task = panel.locator('.widget-todos__input')
  const checkSurface = async () => {
    await expect(task).toBeInViewport({ ratio: 0.98 })
    await expect(panel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(panel).toHaveCSS('box-shadow', 'none')
    const surface = await drawer.evaluate(element => getComputedStyle(element).backgroundColor)
    await expect(panel.locator('.calendar-day-heading')).toHaveCSS('background-color', surface)
    const spacing = await drawer.evaluate(root => {
      const { top, left, right } = root.getBoundingClientRect()
      const rect = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
      const form = rect('.calendar-side-panel__composer')
      return {
        top: Math.min(rect('.calendar-day-heading > div').top, rect('.calendar-day-heading button').top) - top,
        left: rect('.day-notes__composer input').left - left,
        right: right - rect('.calendar-side-panel__add').right,
        bottom: rect('.calendar-side-panel').bottom - form.bottom,
        gap: form.top - rect('.calendar-side-panel > h3.calendar-side-panel__title').bottom,
        overflow: root.scrollWidth - root.clientWidth,
      }
    })
    for (const inset of [spacing.top, spacing.left, spacing.right, spacing.bottom]) {
      expect(inset).toBeGreaterThanOrEqual(12)
      expect(inset).toBeLessThanOrEqual(20)
    }
    expect(spacing.gap).toBeGreaterThanOrEqual(8)
    expect(spacing.gap).toBeLessThanOrEqual(14)
    expect(spacing.overflow).toBe(0)
  }
  await checkSurface()
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 568 })
  await page.locator('[aria-controls="calendar-day-panel"]').click()
  await checkSurface()
  for (let i = 1; i <= 4; i++) {
    await task.fill('Review the train schedule ' + i)
    await task.press('Enter')
    await expect(panel.locator('.calendar-task-card')).toHaveCount(i)
    await expect(task).toHaveValue('')
    await expect(task).toBeInViewport({ ratio: 0.95 })
  }
  await expect(panel.locator('.calendar-day-heading')).toBeInViewport({ ratio: 0.98 })
  await expect(panel.locator('.calendar-v2__drawer-close')).toBeInViewport({ ratio: 0.98 })
})

test('calendar dates keep drafts separate and include events on adjacent month cells', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.clock.setFixedTime(new Date('2026-12-21T12:00:00'))
  await page.addInitScript(() => {
    const base = { sourceType: 'custom', enabled: true, color: '#6b7280', syncPermission: 'read' }
    localStorage.setItem('focusgo.calendar.subscriptions.v1', JSON.stringify([
      { ...base, id: 'custom-lunar', name: '农历', provider: 'builtin', order: 0 },
      { ...base, id: 'team', name: 'Team', provider: 'ics', order: 1 },
    ]))
    localStorage.setItem('focusgo.calendar.icsEvents.v1', JSON.stringify({
      team: [{ id: 'review', subscriptionId: 'team', title: 'Monthly review', dateKey: '2027-01-02', kind: 'event' }],
    }))
  })
  await page.goto('/calendar')
  const panel = page.locator('#calendar-day-panel')
  const date = panel.locator('time')
  const note = panel.locator('.day-notes__composer input')
  const task = panel.locator('.widget-todos__input')
  await expect(date).toHaveAttribute('datetime', '2026-12-21')
  await expect(panel.locator('.calendar-day-heading')).toContainText('十一月十三')
  await expect(panel.locator('.calendar-side-row')).toHaveCount(0)
  await note.fill('Monday note')
  await task.fill('Monday task')
  await panel.getByRole('button', { name: 'Next day' }).click()
  await expect(note).toHaveValue('')
  await expect(task).toHaveValue('')
  await panel.getByRole('button', { name: 'Previous day' }).click()
  await expect(note).toHaveValue('Monday note')
  await expect(task).toHaveValue('Monday task')
  await page.locator('.calendar-mini__cell.is-dim').filter({ hasText: /^2$/ }).click()
  await expect(date).toHaveAttribute('datetime', '2027-01-02')
  await expect(panel.locator('.calendar-side-row')).toHaveText('Monthly review')
  await page.locator('.calendar-mini__cell:not(.is-dim)').filter({ hasText: /^31$/ }).click()
  const nextMonth = page.locator('.calendar-toolbar__nav-btn').last()
  await nextMonth.click()
  await expect(date).toHaveAttribute('datetime', '2027-01-31')
  await nextMonth.click()
  await expect(date).toHaveAttribute('datetime', '2027-02-28')
})

test('backup preview recovers from a broken file and keeps the comparison and actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/workspace/settings?section=data')
  const restore = page.getByRole('button', { name: 'Restore from backup' })
  const dialog = page.getByRole('alertdialog')
  const selectFile = async (name: string, text: string) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), restore.click()])
    await chooser.setFiles({ name, mimeType: name.endsWith('.zip') ? 'application/zip' : 'application/json', buffer: Buffer.from(text) })
  }
  await expect(page.getByRole('button', { name: 'Export ZIP' })).toBeVisible()
  await selectFile('broken.zip', 'corrupt')
  await expect(page.locator('#backup-error')).toContainText('Cannot read this backup')
  await expect(dialog).toHaveCount(0)
  await expect(restore).toBeFocused()
  const tables = Object.fromEntries(['tasks', 'notes', 'projects', 'books', 'trips', 'crm_customers', 'spends']
    .map(name => [name, [{ id: 'example' }]]))
  const sample = JSON.stringify({
    format: 'focus-go-local-backup', schemaVersion: 1, createdAt: Date.now(),
    db: { name: 'workbench-app', version: 17, tables }, localStorage: {},
  })
  const name = 'backup-' + 'December'.repeat(15) + '.JSON'
  for (const [width, height] of [[320, 568], [568, 320], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await selectFile(name, sample)
    await expect(dialog).toContainText(name)
    await expect(page.locator('#backup-error')).toHaveCount(0)
    await expect(dialog.getByRole('row', { name: /Trips/ })).toContainText('1')
    const region = dialog.getByRole('region')
    const action = dialog.getByRole('button', { name: 'Restore and reload' })
    const cancel = dialog.getByRole('button', { name: 'Cancel' })
    await expect(cancel).toBeFocused()
    await expect(action).toBeInViewport({ ratio: 0.98 })
    for (const element of [dialog, region]) {
      expect(await element.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    }
    await region.press('End')
    await expect(region.getByText(/safety copy/i)).toBeInViewport()
    await expect(action).toBeInViewport({ ratio: 0.98 })
    if (width === 568) await cancel.click()
    else await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(restore).toBeFocused()
  }
})

test('leaving legal keeps the requested settings tab, including on reload and back', async ({ page }) => {
  await page.goto('/workspace/settings/legal/privacy-policy')
  const tab = (section: string) => page.locator(`.settings-nav [id$="trigger-${section}"]`)
  await expect(tab('legal')).toHaveAttribute('aria-selected', 'true')
  await tab('weather').click()
  await expect(tab('weather')).toHaveAttribute('aria-selected', 'true')
  await page.reload()
  await expect(tab('weather')).toHaveAttribute('aria-selected', 'true')
  await tab('experience').click()
  await expect(tab('experience')).toHaveAttribute('aria-selected', 'true')
  await page.goBack()
  await expect(tab('legal')).toHaveAttribute('aria-selected', 'true')
  await expect(tab('legal')).toBeFocused()
})

test('settings keeps selection and keyboard focus across legal routes and layout changes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto('/workspace/settings/legal/privacy-policy')
  const list = page.locator('.settings-nav')
  const tab = (name: string) => list.getByRole('tab', { name, exact: true })
  const panel = page.locator('.settings-page__content').getByRole('tabpanel')
  await expect(list).toHaveAttribute('aria-orientation', 'horizontal')
  await expect(tab('Legal')).toBeInViewport({ ratio: 0.99 })
  await tab('Legal').press('ArrowRight')
  await expect(tab('Feedback')).toBeFocused()
  await expect(panel).toHaveAccessibleName('Feedback')
  await expect(tab('Feedback')).toHaveAttribute('aria-controls', (await panel.getAttribute('id'))!)
  await page.setViewportSize({ width: 1512, height: 760 })
  await expect(list).toHaveAttribute('aria-orientation', 'vertical')
  await expect(tab('Feedback')).toBeInViewport({ ratio: 0.99 })
  await page.keyboard.press('ArrowUp')
  await expect(tab('Legal')).toBeFocused()
  await expect(panel).toHaveAccessibleName('Legal')
  await page.keyboard.press('ArrowDown')
  await expect(panel).toHaveAccessibleName('Feedback')
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(tab('Feedback')).toBeInViewport({ ratio: 0.99 })
  await page.keyboard.press('Home')
  await expect(tab('Appearance')).toBeFocused()
  await expect(panel).toHaveAccessibleName('Appearance')
  await expect(tab('Appearance')).toBeInViewport({ ratio: 0.99 })
})

test('settings controls have names and cancelling experimental playback restores focus', async ({ page }) => {
  await page.goto('/workspace/settings')
  const panel = page.locator('.settings-page__content')
  for (const name of ['Appearance', 'Weather', 'Experience']) {
    await page.locator('.settings-nav').getByRole('tab', { name }).click()
    await expect(panel.getByRole('tabpanel')).toHaveAccessibleName(name)
    await expect(panel.getByRole('switch').first()).toBeVisible()
    await expect(panel.getByRole('switch', { name: /^$/ })).toHaveCount(0)
    await expect(panel.getByRole('combobox', { name: /^$/ })).toHaveCount(0)
  }
  const toggle = panel.getByRole('switch', { name: /Netease/ })
  const dialog = page.getByRole('alertdialog')
  for (const dismiss of ['Escape', 'Cancel']) {
    await toggle.press('Space')
    await expect(dialog).toBeVisible()
    if (dismiss === 'Escape') await page.keyboard.press('Escape')
    else await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(toggle).toBeFocused()
    await expect(toggle).not.toBeChecked()
  }
})

test('mobile feedback focuses the missing field and shows its error by the input', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/workspace/settings?section=feedback')
  const panel = page.locator('.settings-page__content')
  const title = panel.getByRole('textbox', { name: 'Title' })
  const details = panel.getByRole('textbox', { name: 'Details' })
  const submit = panel.getByRole('button', { name: 'Send feedback' })
  await panel.getByRole('button', { name: 'Bug report' }).click()
  await expect(panel.getByRole('button', { pressed: true })).toHaveText('Bug report')
  await panel.getByText('Title', { exact: true }).click()
  await expect(title).toBeFocused()
  await submit.click()
  await expect(title).toBeFocused()
  await expect(title).toHaveAccessibleDescription('Title is required')
  await expect(panel.getByRole('alert')).toBeInViewport()
  await title.fill('Sample')
  await submit.click()
  await expect(details).toBeFocused()
  await expect(details).toHaveAccessibleDescription('Details are required')
  await expect(panel.getByRole('alert')).toBeInViewport()
  await details.fill('Offline sample')
  await expect(panel.getByRole('alert')).toHaveCount(0)
})

test('desktop sidebar retains focus while loading and separates navigation from sorting', async ({ page }) => {
  let resume!: () => void
  const ready = new Promise<void>(resolve => { resume = resolve })
  await page.route(/\/SidebarDndNav[^/]*\.(tsx|js)(\?.*)?$/, async route => {
    await ready
    await route.continue()
  })
  await page.goto('/workspace/settings/legal', { waitUntil: 'domcontentloaded' })
  const tasks = page.locator('.focus-sidebar__nav a[href="/tasks"]')
  try {
    await tasks.focus()
    await expect(tasks).toBeFocused()
  } finally {
    resume()
  }
  await expect(tasks).toHaveAttribute('aria-keyshortcuts', 'Space')
  await expect(tasks).toHaveRole('link')
  await expect(tasks).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/tasks$/)
  await tasks.press('Space')
  await expect(tasks).toHaveClass(/is-dragging/)
  // The keyboard sensor registers its listener in a timer after announcing pickup.
  await page.evaluate(() => new Promise<void>(resolve => setTimeout(resolve, 0)))
  // The sensor needs its initial drop target before it can resolve ArrowDown.
  await expect(page.locator('.focus-sidebar [role="status"]').filter({ hasText: /route:tasks.*route:tasks/ })).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  // Picking up an item already applies an identity matrix to every sibling.
  // Drop only once Notes has actually moved up into the previous slot.
  const notes = page.locator('.focus-sidebar__nav a[href="/note"]')
  await expect.poll(() => notes.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42)).toBeLessThan(0)
  await page.keyboard.press('Space')
  await expect(page.locator('.focus-sidebar__nav a[href="/note"] + a[href="/tasks"]')).toBeVisible()
  await expect(page).toHaveURL(/\/tasks$/)
})

test('trip cards stay visible and keyboard accessible with motion disabled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  await page.waitForURL('**/trips/*')
  await page.goto('/trips')
  const card = page.locator('.trips-journal__card').first()
  await expect(card).toHaveCSS('opacity', '1')
  await expect(card).toHaveCSS('animation-delay', '0s')
  await expect(page.locator('.trips-journal__view-tab').last()).toBeInViewport({ ratio: 0.95 })
  await card.focus()
  await page.keyboard.press('Tab')
  await expect(card.locator('.trips-journal__card-delete')).toBeFocused()
  page.once('dialog', dialog => dialog.dismiss())
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/trips$/)
  await expect(card).toBeVisible()
})

test('focus duration popover stays on screen and breathing can be cancelled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/focus')
  const actions = page.locator('.focus-zip-timer__actions')
  const picker = actions.locator('[aria-haspopup=dialog]')
  await picker.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeInViewport({ ratio: 0.99 })
  await expect(dialog.locator('[aria-pressed]')).toHaveCount(6)
  await dialog.locator('[aria-label^="+5"]').click()
  await expect(dialog.locator('[aria-pressed=true]')).toContainText('30')
  await dialog.getByRole('button', { name: '15min' }).click()
  await picker.click()
  await expect(dialog.getByRole('button', { name: '−5 min' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '+5 min' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(picker).toBeFocused()
  const breathe = actions.getByRole('button', { name: /Breathe/ })
  await breathe.click()
  const cancel = page.getByRole('button', { name: 'Cancel breathing exercise' })
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(breathe).toBeFocused()
  await breathe.click()
  await cancel.click()
  await expect(breathe).toBeFocused()
})

test('a quick focus start keeps the selected mode and Enter controls the primary action', async ({ page }) => {
  await page.goto('/focus')
  const actions = page.locator('.focus-zip-timer__actions')
  const mode = page.locator('.focus-zip-timer__modes').getByRole('button', { name: 'Deep Work' })
  await mode.click()
  await actions.getByRole('button', { name: 'Start Focus' }).press('Enter')
  const pause = actions.getByRole('button', { name: 'Pause', exact: true })
  await expect(pause).toBeFocused()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await expect(mode).toBeDisabled()
  await expect(page.locator('.sidebar-timer-mini__mode-select')).toHaveValue('deep-work')
  await page.keyboard.press('Enter')
  await expect(actions.getByRole('button', { name: 'Resume', exact: true })).toBeFocused()
  await actions.getByRole('button', { name: 'Reset' }).click()
  await expect(mode).toBeEnabled()
})

test('the note outline targets repeated Chinese titles by their position', async ({ page }) => {
  await page.goto('/note')
  await expect(page.locator('.note-page')).toBeVisible()
  const id = await page.evaluate(async () => {
    const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
    const contentMd = Array.from({ length: 13 }, (_, i) => '## ' + (i === 0 ? '第一章' : '第二章') + '\n\n' + '段落\n\n'.repeat(14)).join('\n')
    return (await notesRepo.create({ title: 'Outline', contentMd, collection: 'all-notes' })).id
  })
  await page.goto('/note?note=' + id)
  await expect(page.locator('.note-editor__heading-nav-item')).toHaveCount(13)
  await page.getByRole('button', { name: 'Info', exact: true }).click()
  const info = page.locator('[data-note-floating-panel=info]')
  await info.getByText('Contents', { exact: true }).click()
  await info.getByText('第二章', { exact: true }).nth(1).click()
  await expect(page.locator('.note-editor .ProseMirror h2').nth(2)).toBeInViewport()
  await expect(page.locator('.note-editor .ProseMirror h2').first()).not.toBeInViewport()
})

test('navigation stays visible through the exit and honors reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/timeline')
  const open = page.locator('.focus-shell__mobile-bar [aria-controls]')
  const drawer = page.locator('#workspace-navigation')
  await open.click()
  await expect(drawer).toBeVisible()
  await drawer.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  const exit = await drawer.evaluate(async node => {
    node.querySelector<HTMLButtonElement>('.focus-shell__nav-close')!.click()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const animation = node.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'transform')
    if (!animation) throw new Error('Missing drawer exit transition')
    animation.pause()
    const duration = Number(animation.effect!.getTiming().duration)
    animation.currentTime = duration / 2
    const { left, right } = node.getBoundingClientRect()
    const visible = getComputedStyle(node).visibility
    animation.finish()
    return { left, right, visible }
  })
  expect(exit.visible).toBe('visible')
  expect(exit.left).toBeLessThan(0)
  expect(exit.right).toBeGreaterThan(0)
  await expect(drawer).toBeHidden()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open.click()
  await expect(drawer).toBeVisible()
  expect(await drawer.evaluate(node => node.getAnimations().length)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
})

test('a phone itinerary fits its workspace and keeps section navigation in reach', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  await expect(page.locator('.trip-detail-layout')).toBeVisible()
  const sections = page.locator('.trip-detail-layout aside nav button')
  await sections.nth(1).click()
  await expect(page.locator('.trip-itinerary-actions')).toBeInViewport()
  await expect(sections.nth(1)).toHaveAttribute('aria-current', 'location')
  const remaining = await sections.last().evaluate(button => {
    const root = button.closest('.trip-detail-page')!
    const distance = () => root.scrollHeight - root.scrollTop - root.clientHeight
    const before = distance()
    button.click()
    return { before, after: distance(), viewport: root.clientHeight }
  })
  expect(remaining.before).toBeGreaterThan(2 * remaining.viewport)
  expect(remaining.after).toBeLessThanOrEqual(2)
  await expect(sections.last()).toHaveAttribute('aria-current', 'location')
  for (const width of [390, 320, 768, 1024]) {
    await page.setViewportSize({ width, height: 768 })
    await expect.poll(() => page.locator('.trip-detail-page').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 320, height: 568 })
  await sections.nth(2).click()
  await expect(page.locator('[data-section=transport]')).toBeInViewport()
  await expect(sections.nth(2)).toBeInViewport()
  await expect(sections.nth(2)).toHaveAttribute('aria-current', 'location')
})

test('itinerary edits stay reachable from the timeline and map on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  const tabs = page.locator('.trip-itinerary-actions')
  const timeline = tabs.getByRole('tab', { name: 'Timeline' })
  const list = tabs.getByRole('tab', { name: 'List' })
  const firstDay = page.locator('.trip-day-body').first()
  const add = firstDay.getByRole('button', { name: 'Add Activity' })
  const title = firstDay.getByRole('textbox', { name: 'Activity', exact: true })
  await timeline.click()
  await add.click()
  await expect(list).toHaveAttribute('aria-selected', 'true')
  await expect(title).toBeFocused()
  await expect(title).toBeInViewport({ ratio: 0.95 })
  await page.keyboard.type('Late snack')
  await timeline.click()
  const pending = firstDay.getByRole('button', { name: /Late snack.*Time pending/ })
  await pending.press('Enter')
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('Late snack')
  await firstDay.getByRole('textbox', { name: 'Start time' }).fill('23:50')
  await timeline.click()
  await firstDay.getByRole('button', { name: /Late snack.*23:50/ }).click()
  await expect(title).toBeFocused()
  await timeline.click()
  await add.click()
  await expect(title).toHaveValue('')
  await expect(title).toBeFocused()
  await title.fill('Flight')
  await firstDay.getByRole('textbox', { name: 'Start time' }).fill('23:50')
  await timeline.click()
  for (const name of ['Late snack', 'Flight']) {
    const block = firstDay.getByRole('button', { name: new RegExp(name + '.*23:50') })
    await block.click()
    await expect(title).toHaveValue(name)
    await timeline.click()
  }
  await tabs.getByRole('tab', { name: 'Map' }).click()
  await tabs.getByRole('button', { name: 'Add Day' }).click()
  const label = page.getByRole('textbox', { name: 'Day label' }).last()
  await expect(label).toBeFocused()
  await expect(label).toBeInViewport({ ratio: 0.95 })
  await page.keyboard.type('Return home')
  await expect(label).toHaveValue('Return home')
  await expect(page.locator('.trip-day-heading')).toHaveCount(6)
  await expect(page.locator('.trip-activity-toggle')).toHaveCount(18)
  expect(await page.locator('.trip-detail-page').evaluate(root => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1)
})

test('itinerary commands open the right collapsed day without stealing focus on later view switches', async ({ page }) => {
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  const headings = page.locator('.trip-day-heading')
  await headings.first().click()
  await headings.last().click()
  const tabs = page.locator('.trip-itinerary-actions')
  await tabs.getByRole('tab', { name: 'Map' }).click()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.command-palette input').fill('Add activity to Day 5')
  await page.keyboard.press('Enter')
  const title = page.locator('.trip-day-body').last().getByRole('textbox', { name: 'Activity', exact: true })
  await expect(title).toBeFocused()
  await expect(title).toBeInViewport({ ratio: 0.95 })
  await expect(headings.first()).toHaveAttribute('aria-expanded', 'false')
  await expect(headings.last()).toHaveAttribute('aria-expanded', 'true')
  await title.fill('Early train')
  await page.locator('.trip-day-body').last().getByRole('textbox', { name: 'Start time' }).fill('03:15')
  await tabs.getByRole('tab', { name: 'Timeline' }).click()
  await page.getByRole('button', { name: /Early train.*03:15/ }).press('Space')
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('Early train')
  await tabs.getByRole('tab', { name: 'Timeline' }).click()
  const list = tabs.getByRole('tab', { name: 'List' })
  await list.click()
  await expect(list).toBeFocused()
  await expect(title).toHaveCount(0)
  await page.getByRole('button', { name: 'All Trips', exact: true }).click()
  await page.locator('.trips-journal__card').first().click()
  await tabs.getByRole('tab', { name: 'Timeline' }).click()
  await expect(page.getByRole('button', { name: /Early train.*03:15/ })).toHaveCount(1)
})

test('short trip sections keep the selected heading when multiple anchors share the bottom edge', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: 'Blank trip' }).click()
  const sections = page.locator('.trip-detail-layout aside nav button')
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height })
    for (const name of ['transport', 'stay', 'food', 'budget', 'checklist', 'notes']) {
      const button = sections.filter({ hasText: new RegExp(name, 'i') })
      await button.click()
      await expect(page.locator('[data-section="' + name + '"]')).toBeInViewport()
      // Allow the scroll listener and its scheduled frame to update aria-current.
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      await expect(button).toHaveAttribute('aria-current', 'location')
    }
    await page.locator('.trip-detail-page').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }))
    await expect(sections.first()).toHaveAttribute('aria-current', 'location')
  }
})

test.describe('trip activity dialogs', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
    await page.goto('/trips')
    await page.locator('.trips-journal__new').click()
    await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
    await page.locator('.trip-detail-layout aside nav button').nth(1).click()
    const activity = page.locator('.trip-activity-toggle').first()
    await expect(activity).toHaveAttribute('aria-expanded', 'false')
    await activity.click()
    await expect(activity).toHaveAttribute('aria-expanded', 'true')
  })

  test('place search fits small screens and Enter cannot pick a stale or composing result', async ({ page }) => {
    await page.route('https://nominatim.openstreetmap.org/search**', route => {
      const term = new URL(route.request().url()).searchParams.get('q')
      return route.fulfill({ json: Array.from({ length: 6 }, (_, i) => ({
        place_id: i, display_name: term + ' ' + i + ', ' + 'City'.repeat(24), lat: '35', lon: '139',
      })) })
    })
    const pin = page.getByRole('button', { name: 'Choose a location' }).first()
    const location = page.locator('.trip-activity-location input').first()
    const initial = await location.inputValue()
    await pin.click()
    const dialog = page.getByRole('dialog', { name: 'Choose a location' })
    const query = dialog.getByRole('textbox', { name: 'Search places' })
    await expect(query).toBeFocused()
    await expect(dialog.getByRole('button', { name: initial + ' 0' })).toBeVisible()
    const top = (await query.boundingBox())!.y
    await query.fill('Park')
    await query.press('Enter')
    await expect(dialog).toBeVisible()
    await expect(location).toHaveValue(initial)
    await query.fill('x')
    await expect(dialog.getByRole('status')).toHaveText('Enter at least two characters.')
    expect((await query.boundingBox())!.y).toBeCloseTo(top, 0)
    await query.fill('Station')
    const last = dialog.getByRole('button', { name: 'Station 5' })
    await expect(last).toBeVisible()
    await query.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(dialog).toBeVisible()
    for (const [width, height] of [[320, 568], [844, 390], [720, 450], [1440, 900]]) {
      await page.setViewportSize({ width, height })
      await expect(dialog).toBeInViewport({ ratio: 0.99 })
      await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    }
    await last.click()
    await expect(location).toHaveValue('Station 5')
    await expect(pin).toBeFocused()
    await pin.click()
    await query.press('Escape')
    await expect(pin).toBeFocused()
  })

  test('attachment preview traps Tab, closes with Escape and restores the thumbnail', async ({ page }) => {
    const name = 'walk-' + 'December'.repeat(9) + '.svg'
    const file = page.locator('[data-section=itinerary] input[type=file]').first()
    await file.setInputFiles({
      name, mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="620" height="400"><circle cx="30" cy="30" r="20"/></svg>'),
    })
    const thumb = page.getByTitle(name).first()
    const dialog = page.getByRole('dialog', { name })
    const close = dialog.getByRole('button', { name: 'Close preview' })
    await thumb.click()
    await expect(close).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(close).toBeFocused()
    await expect(dialog).toBeInViewport({ ratio: 0.99 })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(thumb).toBeFocused()
    await page.setViewportSize({ width: 844, height: 390 })
    await thumb.click()
    await expect(dialog).toBeInViewport({ ratio: 0.99 })
    await close.click()
    await expect(thumb).toBeFocused()
  })
})


for (const width of [390, 1512]) {
  test('tasks remain readable and actionable with reduced motion at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/tasks')
    await page.locator('.tasks-page').waitFor()
    await page.evaluate(async () => {
      const load = (url: string) => import(/* @vite-ignore */ url)
      const { tasksRepo } = await load('/src/data/repositories/tasksRepo.ts')
      await tasksRepo.add({ title: 'Check the invitation', status: 'todo', priority: 'medium' })
    })
    await page.reload()
    const card = page.locator('.task-card-shell').filter({ hasText: 'Check the invitation' })
    await expect(card).toHaveCSS('opacity', '1')
    await expect(card).toBeInViewport({ ratio: 0.95 })
    await card.click()
    await expect(page.locator('.task-drawer-panel')).toBeVisible()
  })
}

test('an active timer does not appear as a finished session', async ({ page }) => {
  await page.goto('/focus')
  const history = page.locator('.focus-zip-history')
  await expect(history).toBeVisible()
  await page.getByRole('button', { name: 'Start Focus', exact: true }).first().click()
  await expect(page.locator('.focus-zip-timer__actions').getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.reload()
  await expect(history).toBeVisible()
  await expect(page.locator('.focus-zip-timer__actions').getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(history).not.toContainText('Abandoned')
})

test('trip journal traps focus and action menus fit narrow and short screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto('/trips')
  await page.locator('.trips-journal__new').click()
  await page.getByRole('button', { name: /Tokyo Essentials/ }).click()
  await page.locator('select:has(option[value=Done])').first().selectOption('Done')
  const journal = page.getByRole('button', { name: 'Open journal' })
  await journal.click()
  const dialog = page.getByRole('dialog', { name: /travel journal/i })
  const close = dialog.getByRole('button', { name: 'Close', exact: true })
  await expect(close).toBeFocused()
  await expect(close).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await dialog.getByRole('textbox').first().fill('Evening walk')
  await dialog.getByRole('textbox').last().press('Tab')
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(journal).toBeFocused()

  const sections = page.locator('.trip-detail-layout aside nav button')
  for (const name of ['Export', 'Packing template']) {
    if (name === 'Packing template') {
      await page.setViewportSize({ width: 568, height: 320 })
      await sections.nth(6).click()
    }
    const trigger = page.getByRole('button', { name, exact: true })
    await trigger.press('ArrowDown')
    const menu = page.getByRole('menu', { name, exact: true })
    await expect(menu).toBeInViewport({ ratio: 0.99 })
    await expect(menu.getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(menu.getByRole('menuitem').last()).toBeInViewport({ ratio: 0.95 })
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(trigger).toBeFocused()
  }

  await sections.last().click()
  const notes = page.locator('section[data-section=notes] textarea').last()
  await notes.fill('Last edit before leaving')
  // Trigger navigation in the same frame, inside the debounce interval.
  await page.locator('.trip-detail-layout aside > button').first().evaluate(button => (button as HTMLButtonElement).click())
  await page.locator('.trips-journal__card').first().click()
  await expect(notes).toHaveValue('Last edit before leaving')
  await journal.click()
  await expect(dialog.getByRole('textbox').first()).toHaveValue('Evening walk')
})

test('desktop sidebar fits default links at laptop heights and keeps focus during resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/note')
  const nav = page.locator('.focus-sidebar__nav:not(.focus-sidebar__nav--system)')
  const toggle = page.locator('.focus-sidebar__toggle')
  await expect(nav.locator('a[href="/labs"]')).toBeVisible()
  for (const height of [800, 768, 720]) {
    await page.setViewportSize({ width: 1280, height })
    for (const expanded of [true, false]) {
      if (await toggle.getAttribute('aria-expanded') !== String(expanded)) await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', String(expanded))
      await expect.poll(() => nav.evaluate(el => {
        const bounds = el.getBoundingClientRect()
        return [...el.querySelectorAll('a')].every(a => {
          const r = a.getBoundingClientRect()
          return r.top >= bounds.top + 4 && r.bottom <= bounds.bottom - 4 && r.height >= 34
            && a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })
      })).toBe(true)
    }
  }
  await toggle.click()
  await page.setViewportSize({ width: 1280, height: 520 })
  await page.goto('/labs')
  const search = page.locator('.focus-sidebar__search')
  await search.focus()
  await page.setViewportSize({ width: 1280, height: 501 })
  await expect(search).toBeFocused()
  await expect(search).toBeInViewport({ ratio: 1 })
})

test('weather stops using device coordinates on revocation and can open settings on a small screen', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 30.2936, longitude: 120.1614 })
  await page.setViewportSize({ width: 1440, height: 900 })
  let forecasts = 0
  await page.route('https://api.open-meteo.com/v1/forecast?**', route => {
    forecasts++
    return route.fulfill({ json: {
      current: { time: '2026-12-21T13:20', temperature_2m: 13, weather_code: 1, is_day: 1 },
      daily: { time: ['2026-12-21', '2026-12-22'], weather_code: [1, 61],
        temperature_2m_max: [15, 6], temperature_2m_min: [10, 2], sunset: ['2026-12-21T18:00'] },
    } })
  })
  await page.goto('/')
  const card = page.locator('.weather-card')
  const tip = card.locator('.weather-card__tomorrow')
  await expect(tip).toContainText('colder tomorrow')
  expect(await tip.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await context.clearPermissions()
  await expect(card).toContainText('Location access off')
  await expect(card.locator('.weather-card__temp-value')).toHaveCount(0)
  expect(forecasts).toBe(1)
  await context.grantPermissions(['geolocation'])
  await expect(card.locator('.weather-card__temp-value')).toHaveText('13')
  expect(forecasts).toBe(2)
  await context.clearPermissions()
  await expect(card).toContainText('Location access off')
  await page.setViewportSize({ width: 320, height: 568 })
  await page.locator('[data-widget=weather] .widget-glance').click()
  const settings = page.getByRole('link', { name: 'Weather settings' })
  await expect(settings).toBeInViewport({ ratio: 1 })
  await settings.press('Enter')
  await expect(page.locator('.settings-nav [id$=trigger-weather]')).toHaveAttribute('aria-selected', 'true')
  expect(forecasts).toBe(2)
})

test('mobile navigation keeps the close button in its header after scrolling', async ({ page }) => {
  for (const [width, height] of [[568, 320], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/note')
    await page.locator('.focus-shell__mobile-bar [aria-controls]').click()
    const sidebar = page.locator('aside.focus-sidebar')
    const close = page.locator('.focus-shell__nav-close')
    await expect(close).toBeFocused()
    await sidebar.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect.poll(() => sidebar.evaluate(el => {
      const header = el.querySelector('.focus-sidebar__top')!.getBoundingClientRect()
      const button = document.querySelector('.focus-shell__nav-close')!.getBoundingClientRect()
      return button.top >= header.top && button.bottom <= header.bottom
    })).toBe(true)
    await close.press('Escape')
    await expect(page.locator('.focus-shell__mobile-bar [aria-controls]')).toBeFocused()
  }
})

test('weather switching keeps the forecast anchored during rapid input and reduced motion', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 30.2936, longitude: 120.1614 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true })
  })
  const dates = ['2026-12-21', '2026-12-22', '2026-12-23']
  await page.route('https://api.open-meteo.com/v1/forecast?**', route => route.fulfill({ json: {
    current: { time: '2026-12-21T13:20', temperature_2m: 13, weather_code: 1, is_day: 1 },
    daily: { time: dates, weather_code: [1, 63, 73], temperature_2m_max: [15, 8, -2],
      temperature_2m_min: [10, 4, -7], precipitation_probability_max: [0, 80, 65] },
    hourly: { time: dates.flatMap(day => Array.from({ length: 24 }, (_, hour) => day + 'T' + String(hour).padStart(2, '0') + ':00')) },
  } }))
  await page.goto('/')
  const card = page.locator('.weather-card')
  const tabs = card.getByRole('tab')
  await expect(tabs).toHaveCount(3)
  const canvas = await card.locator('canvas').elementHandle()
  const geometry = () => card.evaluate(el => ['hero', 'days'].map(name =>
    el.querySelector('.weather-card__' + name)!.getBoundingClientRect().top - el.getBoundingClientRect().top))
  const start = await geometry()
  await tabs.nth(1).click()
  await expect(card.locator('.weather-card__temp-value')).toHaveText('8')
  expect(await geometry()).toEqual(start)
  const firstFrames = await tabs.evaluateAll(async buttons => {
    const selections = []
    for (const index of [2, 1, 0, 1, 2]) {
      const button = buttons[index] as HTMLButtonElement
      button.click()
      await new Promise(requestAnimationFrame)
      selections.push(button.getAttribute('aria-selected'))
    }
    return selections
  })
  expect(firstFrames).toEqual(['true', 'true', 'true', 'true', 'true'])
  await expect(card.locator('.weather-card__temp-value')).toHaveText('-2')
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')
  expect(await canvas?.evaluate(el => el.isConnected)).toBe(true)
  const retained = await tabs.nth(2).evaluate(button => button.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }),
  ))
  expect(retained).toBe(true)
  await tabs.nth(2).press('ArrowRight')
  await expect(tabs.first()).toBeFocused()
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await tabs.first().press('End')
  await expect(tabs.last()).toBeFocused()
  await expect(card.locator('.weather-card__temp-value')).toHaveText('-2')
  expect(await card.locator('.weather-card__days').evaluate(el =>
    parseFloat(getComputedStyle(el, '::before').transitionDuration))).toBeLessThanOrEqual(0.001)

  await page.locator('[data-widget=weather] .adaptive-widget__expand').click()
  const hours = page.locator('.weather-detail__hours')
  await expect(hours.locator('time').first()).toHaveAttribute('datetime', dates[0] + 'T13:00')
  const section = await hours.locator('..').elementHandle()
  await hours.evaluate(el => { el.scrollLeft = 180 })
  const nextDay = page.locator('.weather-detail__days button').nth(1)
  await nextDay.click()
  await expect(hours.locator('time').first()).toHaveAttribute('datetime', dates[1] + 'T00:00')
  expect(await hours.evaluate(el => el.scrollLeft)).toBe(0)
  expect(await section?.evaluate(el => el.isConnected)).toBe(true)
  await page.setViewportSize({ width: 390, height: 510 })
  await nextDay.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await nextDay.click()
  await expect(hours).toBeInViewport({ ratio: 0.95 })
})

test('short dashboard scenery stays clear of long quotes, notes and the toolbar', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1400, height: 600 })
  await page.addInitScript(() => {
    const text = 'The train crosses a valley of clouds while the field below changes colour and the afternoon sun disappears behind the mountains.'
    localStorage.setItem('focusgo.dashboard.quotes', JSON.stringify({
      library: 'mine',
      mine: [text, text + ' Today.'].map((line, i) => ({ id: String(i), text: line, author: 'The author of a long journal from the mountains', addedAt: i + 1 })),
    }))
  })
  await page.goto('/')
  await expect(page.locator('.scenic-view')).toBeVisible()
  for (const [width, height] of [[1400, 600], [1600, 561], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await page.locator('.dash-hero__quote').hover()
    await expect.poll(() => page.locator('.dash-header').evaluate(header => {
      const box = (selector: string) => header.querySelector(selector)!.getBoundingClientRect()
      const caption = box('.dash-hero__quote-by')
      const scene = box('.scenic-view')
      const actions = [...header.querySelectorAll('.dash-hero__quote-next, .dash-scene-picker')]
      return scene.width > 120 && scene.left >= box('.dash-hero__day').right
        && scene.right <= box('.dash-notes-anchor').left && caption.bottom <= box('.dash-toolbar').top + 1
        && actions.length >= 3 && actions.every(button => {
          const r = button.getBoundingClientRect()
          return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })
    })).toBe(true)
  }
})

test('widget management stays operable below the toolbar when resizing the dashboard', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await expect(page.locator('.adaptive-widget').first()).toBeVisible()
  const manage = page.getByRole('button', { name: 'Manage widgets visibility' })
  const panel = page.locator('.dashboard-widgets')
  await manage.click()
  for (const [width, height] of [[1280, 720], [390, 844], [812, 375], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await expect(panel).toBeVisible()
    await expect(manage).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => panel.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const toolbar = document.querySelector('.dash-toolbar')!.getBoundingClientRect()
      const nav = document.querySelector('.dashboard-bottom-navigation')?.getBoundingClientRect()
      return rect.top >= toolbar.bottom - 1 && rect.bottom <= (nav?.top ?? innerHeight) + 1
    }), { message: `panel overlaps dashboard controls at ${width} × ${height}` }).toBe(true)
    await manage.click({ trial: true })
  }
  await manage.click()
  await expect(panel).toBeHidden()
  await expect(page.getByRole('button', { name: 'Edit layout' })).toBeVisible()
})

test('widget confirmation contains keyboard focus and returns it to the edited switch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('.adaptive-widget').first()).toBeVisible()
  await page.getByRole('button', { name: 'Edit layout' }).click()
  await page.getByRole('button', { name: 'Manage widgets visibility' }).click()
  const tasks = page.locator('#widget-toggle-tasks')
  const dialog = page.getByRole('dialog', { name: 'Hide widget' })
  await tasks.press('Space')
  await expect(dialog).toHaveAccessibleDescription(/Tasks.*Manage widgets/)
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
    await page.keyboard.press(key)
    await expect(dialog.locator(':focus')).toHaveCount(1)
  }
  await page.keyboard.press('Escape')
  await expect(tasks).toBeFocused()
  await expect(tasks).toBeChecked()
  await tasks.click()
  await dialog.getByRole('button', { name: 'Hide widget' }).click()
  await expect(tasks).toBeFocused()
  await expect(tasks).not.toBeChecked()
  await tasks.press('Space')
  await expect(tasks).toBeChecked()
})

test('discarding a custom view draft before creating another view resets the editor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem('focusgo.dashboard.customViews.v1', JSON.stringify([
      { id: 'existing', name: 'Work', items: [] }, { id: 'next', name: 'Weekend', items: [] },
    ]))
  })
  await page.goto('/?view=existing')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const name = page.getByRole('textbox', { name: 'View name' })
  const picker = page.getByRole('combobox', { name: 'My views' })
  await button('Edit view').click()
  await name.fill('Uncommitted')
  await picker.selectOption('next')
  const guard = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
  await expect(guard).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guard).toBeHidden()
  await expect(name).toHaveValue('Uncommitted')
  await button('New view').click()
  await button('Discard changes').click()
  await expect(page.locator('#new-view-name')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('#new-view-name')).toBeHidden()
  await expect(page.locator('.custom-view__heading h2')).toHaveText('Work')
  await expect(button('New view')).toBeFocused()
  await button('New view').press('Enter')
  await page.locator('#new-view-name').fill('Temporary')
  await button('Create view').click()
  await expect(picker.locator('option:checked')).toHaveText('Temporary')
  await expect(page.locator('.custom-view__heading input')).toBeFocused()
  await button('New view').click()
  await button('Discard changes').click()
  await expect(page.locator('#new-view-name')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.adaptive-widget').first()).toBeVisible()
  await expect(picker.locator('option')).toHaveCount(3)
  expect(await page.evaluate(() => localStorage.getItem('focusgo.dashboard.customViews.v1'))).not.toContain('Temporary')
})

test('long custom view names leave room for the toolbar and deletion controls', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => localStorage.setItem('focusgo.dashboard.customViews.v1', JSON.stringify([
    { id: 'long', name: 'W'.repeat(40), items: [] },
  ])))
  await page.goto('/?view=long')
  const actions = page.locator('.custom-view__actions')
  await actions.getByRole('button', { name: 'Delete view' }).click()
  await expect(page.locator('.custom-view__confirm')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await expect.poll(() => actions.evaluate(el => new Set(Array.from(el.children, child => child.getBoundingClientRect().top)).size)).toBe(1)
  for (const [width, height] of [[1280, 720], [1440, 900], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => page.evaluate(() => {
      const el = (selector: string) => document.querySelector<HTMLElement>(selector)!
      const picker = el('.dash-toolbar__select')
      const add = el('.dash-toolbar__add')
      return picker.offsetWidth <= 200 && add.offsetWidth >= 30 &&
        ['.custom-view__confirm', '.custom-view', '.focus-shell__route-layer'].every(selector =>
          el(selector).scrollWidth <= el(selector).clientWidth + 1)
    }), { message: `long name at ${width} × ${height}` }).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(actions.getByRole('button', { name: 'Delete view' })).toBeFocused()
  await expect(page.locator('.custom-view__confirm')).toBeHidden()
  const note = page.locator('#fg-notes-paper-stack')
  await expect.poll(() => note.evaluate(el => {
    const slot = document.querySelector('.dash-toolbar__notes-slot')!.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return slot.width > 0 && Math.abs(slot.left - r.left) < 2 && Math.abs(slot.top - r.top) < 2
  })).toBe(true)
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.locator('.custom-view__heading h2')).toHaveText(/ copy$/)
})

test('calendar note previews stay on screen and let readers reach the last note', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.clock.setFixedTime(new Date(2026, 11, 22, 11))
  await page.addInitScript(() => localStorage.setItem('focusgo.calendar.dayNotes.v1', JSON.stringify({
    notes: Array.from({ length: 16 }, (_, i) => ({
      id: String(i), date: '2026-12-22', text: i + ' · ' + 'Reminder for the day. '.repeat(5), createdAt: i + 1,
    })),
  })))
  await page.goto('/calendar')
  const day = page.locator('.calendar-month-grid__cell.is-today')
  const peek = page.locator('.day-note-peek')
  const checkLines = async () => {
    const lines = day.locator('.calendar-chip--note')
    const more = day.locator('.calendar-month-grid__more')
    await expect(more).toHaveText('+' + (16 - await lines.count()))
    const date = await day.locator('.calendar-month-grid__date').boundingBox()
    expect((await more.boundingBox())!.x).toBeGreaterThan(date!.x + date!.width)
    expect(await lines.evaluateAll(nodes => nodes.every(node => node.clientHeight >= node.scrollHeight))).toBe(true)
  }
  await day.hover()
  await checkLines()
  await expect(peek).toBeInViewport({ ratio: 0.99 })
  await peek.locator('ul').hover()
  await page.mouse.wheel(0, 3000)
  await expect(peek.locator('li').last()).toBeInViewport({ ratio: 0.98 })
  await page.keyboard.press('Escape')
  await expect(peek).toHaveCount(0)
  await page.mouse.move(20, 20)
  await day.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(day).toBeFocused()
  await expect(peek).toBeInViewport({ ratio: 0.99 })
  await page.setViewportSize({ width: 1321, height: 600 })
  await expect(peek).toBeInViewport({ ratio: 0.99 })
  await checkLines()
  await day.press('End')
  await expect(peek.locator('li').last()).toBeInViewport({ ratio: 0.98 })
  await day.press('Escape')
  await expect(peek).toHaveCount(0)
  await expect(day).toBeFocused()
  await day.click()
  await expect(peek).toHaveCount(0)
})

test('timeline row actions dismiss, hand back focus and stay inside short windows', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/calendar')
  const input = page.locator('#calendar-day-panel .widget-todos__input')
  for (let index = 1; index <= 5; index++) {
    const name = 'Agenda item ' + index
    await input.fill(name)
    await input.press('Enter')
    await expect(page.locator('#calendar-day-panel')).toContainText(name)
  }
  await page.locator('a[href="/timeline"]').first().click()
  await page.locator('.timeline-burst button[aria-expanded=false]').click()
  const more = page.locator('.timeline-more')
  await expect(more).toHaveCount(5)
  const open = page.locator('.timeline-more[aria-expanded=true], .timeline-more[open]')
  const menu = page.locator('.timeline-more__menu')
  await more.first().click()
  await more.nth(2).click()
  await expect(open).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(more.nth(2)).toBeFocused()
  await expect(open).toHaveCount(0)
  await more.first().click()
  await page.locator('.timeline-page__header h1').click()
  await expect(open).toHaveCount(0)
  await more.first().press('Enter')
  await expect(menu.getByRole('menuitem', { name: 'Pin item' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menu).toHaveCount(0)
  await expect(page.locator('.timeline-burst__items h2 a').nth(1)).toBeFocused()
  await page.setViewportSize({ width: 1400, height: 600 })
  await page.getByRole('button', { name: 'More · Agenda item 4' }).press('Enter')
  await expect(menu).toBeInViewport({ ratio: 0.99 })
  await expect(menu.getByRole('menuitem', { name: 'Pin item' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Hide item' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('menuitem', { name: 'Pin item' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  const pinned = page.locator('.timeline-item[data-pinned=true]')
  await expect(pinned).toContainText('Agenda item 4')
  await expect(pinned.locator('.timeline-more')).toBeFocused()
  await page.keyboard.press('Enter')
  await menu.getByRole('menuitem', { name: 'Hide item' }).click()
  await expect(pinned).toHaveCount(0)
  await expect(page.locator('.timeline-more:focus, .timeline-burst__toggle:focus')).toHaveCount(1)
})

test.describe('task drawer pickers', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 600 })
    await page.clock.setFixedTime(new Date(2026, 11, 22, 10))
    await page.goto('/tasks')
    const composer = page.getByPlaceholder('Add a new task...')
    await composer.fill('Prepare the presentation')
    await composer.press('Enter')
    await page.locator('.task-card-shell').filter({ hasText: 'Prepare the presentation' }).click()
  })

  test('range waits for both dates and cancelling a replacement preserves the old pair', async ({ page }) => {
    const drawer = page.locator('.task-drawer-panel')
    const range = drawer.getByRole('button', { name: 'Date range' })
    const day = (date: string) => page.locator(`[data-day="${date}"] button`)
    await range.click()
    await day('2026-12-30').click()
    await expect(range).toHaveAttribute('aria-expanded', 'true')
    await expect(range).toHaveText('Select range')
    await page.getByRole('button', { name: /next month/i }).click()
    await day('2027-01-03').press('Enter')
    await expect(range).toHaveText('Dec 30, 2026 – Jan 03, 2027')
    await expect(range).toBeFocused()
    await range.press('Enter')
    await day('2026-12-15').click()
    await page.keyboard.press('Escape')
    await expect(range).toBeFocused()
    await expect(range).toHaveText('Dec 30, 2026 – Jan 03, 2027')
    await expect(drawer.getByRole('button', { name: 'Due date' })).toHaveText('Select date')
  })

  test('time lets Tab reach presets and keeps the full list usable in a short window', async ({ page }) => {
    const drawer = page.locator('.task-drawer-panel')
    const time = drawer.getByRole('button', { name: 'Time', exact: true })
    const input = page.getByPlaceholder('HH:MM')
    const preset = page.getByRole('button', { name: '09:00' })
    await drawer.getByRole('button', { name: 'Reminder', exact: true }).click()
    await page.locator('[data-day="2026-12-30"] button').click()
    await time.click()
    await input.fill('935')
    await input.press('Tab')
    await expect(preset).toBeFocused()
    await expect(time).toHaveText('Select time')
    expect(await preset.evaluate(el => el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight))).toBe(true)
    await preset.press('Enter')
    await expect(time).toHaveText('09:00')
    await time.click()
    await input.fill('1530')
    await page.getByRole('button', { name: 'Show all times' }).click()
    const last = page.getByRole('button', { name: '23:55' })
    await expect(page.getByRole('button', { name: '15:30' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('button', { name: '15:45' })).toBeFocused()
    await page.keyboard.press('End')
    await expect(last).toBeFocused()
    await expect(last).toBeInViewport({ ratio: 0.99 })
    await last.click()
    await expect(time).toHaveText('23:55')
    await time.click()
    await input.fill('1015')
    await input.press('Escape')
    await expect(time).toBeFocused()
    await expect(time).toHaveText('23:55')
    await drawer.getByRole('button', { name: 'Close', exact: true }).first().click()
    await expect(drawer).toBeHidden()
    await page.reload()
    await page.locator('.task-card-shell').filter({ hasText: 'Prepare the presentation' }).click()
    await expect(time).toHaveText('23:55')
  })

  test('long tag lists scroll independently and keep the add field visible', async ({ page }) => {
    const trigger = page.locator('.task-detail-tags__add')
    const field = page.getByPlaceholder('Custom tag')
    const panel = page.getByRole('dialog').filter({ has: field })
    const longName = 'W'.repeat(60)
    await trigger.click()
    for (const tag of [...Array.from({ length: 10 }, (_, i) => 'Schedule ' + i), longName]) {
      await field.fill(tag)
      await field.press('Enter')
    }
    await expect(panel).toBeInViewport({ ratio: 0.99 })
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    const first = panel.getByRole('button').first()
    const last = panel.getByRole('button', { name: longName })
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport({ ratio: 0.99 })
    await expect(last).toHaveAttribute('aria-pressed', 'true')
    await last.press('Space')
    await expect(last).toHaveAttribute('aria-pressed', 'false')
    await first.scrollIntoViewIfNeeded()
    await expect(first).toBeInViewport({ ratio: 0.99 })
    await expect(field).toBeInViewport({ ratio: 0.99 })
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(page.locator('.task-detail-tags__values')).not.toContainText(longName)
  })
})
