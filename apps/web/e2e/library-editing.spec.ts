import { expect, test } from '@playwright/test'

test('library: retry, enrich the correct book without an ISBN and reopen both records', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/auth/**', route => route.fulfill({ json: null }))
  await page.route('**/api/sync/**', route => route.abort())
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
  let available = false
  let imports = 0
  await page.route('https://openlibrary.org/**', route => route.fulfill({ status: 503, json: {} }))
  await page.route('https://www.googleapis.com/books/**', route => route.fulfill(available
    ? { json: { items: [{ id: 'remote', volumeInfo: { title: '样书乙', authors: ['作者乙'], publisher: '测试出版社' } }] } }
    : { status: 503, json: {} }))
  await page.route('https://api.crossref.org/**', async route => {
    imports++
    await route.fulfill({ json: { message: { items: [] } } })
  })
  await page.route('https://gutendex.com/**', route => route.fulfill({ json: { results: [] } }))
  await page.goto('/')
  await expect(page.locator('.adaptive-widget').first()).toBeVisible()
  const ids = await page.evaluate(async () => {
    const { booksRepo } = await import('/src/data/repositories/booksRepo.ts')
    const add = async (letter: string) => (await booksRepo.create({
      source: 'manual', sourceId: letter, title: '样书' + letter, authors: ['作者' + letter],
      reflection: '感想' + letter, status: 'reading', progress: 35, subjects: [], lastSyncedAt: Date.now(),
    })).id
    return [await add('乙'), await add('甲')]
  })
  await page.reload()
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.locator('[data-widget="library"] > button').click()
  await page.locator('.widget-detail .life-library-open').press('Enter')
  const panel = page.locator('.life-modal__panel')
  const input = panel.locator('.life-library-search input')
  await panel.locator('textarea').focus()
  await input.fill('样书乙')
  const gap = await input.evaluate(el =>
    el.closest('form')!.getBoundingClientRect().top - el.closest('.life-detail-split')!.getBoundingClientRect().top)
  expect(gap).toBeGreaterThanOrEqual(4)
  await input.press('Enter')
  await expect(panel.getByRole('status')).toContainText('请重试')
  available = true
  await panel.locator('button[type=submit]').click()
  const add = panel.getByRole('button', { name: '添加', exact: true })
  await add.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(panel).toContainText('测试出版社')
  expect(imports).toBe(1)
  await expect(panel.locator('textarea')).toHaveValue('感想乙')
  const statuses = panel.locator('.life-library-status')
  for (const name of ['想读', '读完', '在读']) {
    const button = statuses.getByRole('button', { name, exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
  }
  await page.reload()
  const stored = await page.evaluate(async ids => {
    const { booksRepo } = await import('/src/data/repositories/booksRepo.ts')
    const books = await booksRepo.list()
    return [books.length, ...ids.map(id => books.find(book => book.id === id))]
  }, ids)
  expect(stored).toMatchObject([
    2,
    { title: '样书乙', reflection: '感想乙', publisher: '测试出版社', status: 'reading', progress: 100 },
    { title: '样书甲', reflection: '感想甲', status: 'reading', progress: 35 },
  ])
  expect(stored[2]).not.toHaveProperty('publisher', '测试出版社')
})

test('library: filter by shelf, keep a drag on the original book, and recover keyboard focus', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ json: null }))
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
  await page.goto('/')
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.locator('[data-widget="library"] > button').click()
  const open = page.locator('.widget-detail .life-library-open')
  await open.click()
  const panel = page.locator('.life-modal__panel')
  await panel.locator('.life-library-empty button').click()
  await expect(panel.locator('.life-library-search input')).toBeFocused()
  await page.keyboard.press('Escape')
  const quick = page.locator('.widget-detail .life-quick-add--library input')
  for (const name of ['样书甲', '样书乙']) {
    await quick.fill(name)
    await quick.press('Enter')
    await expect(quick).toHaveValue('')
  }
  await open.click()
  const filters = panel.getByRole('group', { name: '按阅读状态筛选' })
  const want = filters.getByRole('button', { name: /想读/ })
  const reading = filters.getByRole('button', { name: /在读/ })
  const rows = panel.locator('.life-sidebar-item')
  const slider = panel.getByRole('slider')
  const title = panel.locator('h2')
  const reflection = panel.locator('textarea')
  await want.press('Space')
  await expect(want).toHaveAttribute('aria-pressed', 'true')
  await expect(title).toHaveText('样书乙')
  await reflection.fill('乙的感想')
  const box = (await slider.boundingBox())!
  const move = (pct: number) => page.mouse.move(box.x + box.width * pct, box.y + box.height / 2)
  await move(0.35)
  await page.mouse.down()
  await expect(slider).toHaveAttribute('aria-valuenow', '35')
  await move(0.65)
  await expect(slider).toHaveAttribute('aria-valuenow', '65')
  await expect(rows).toHaveCount(2)
  await page.mouse.up()
  await expect(rows).toHaveCount(1)
  await expect(title).toHaveText('样书甲')
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await reflection.fill('甲的感想')
  await reading.click()
  await expect(title).toHaveText('样书乙')
  await expect(reflection).toHaveValue('乙的感想')
  await expect(slider).toHaveAttribute('aria-valuenow', '65')
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await expect(slider).toHaveAttribute('aria-valuenow', '67')
  await slider.press('End')
  await expect(rows).toHaveCount(0)
  await expect(reading).toBeFocused()
  await expect(panel.locator('textarea')).toHaveCount(0)
  await panel.getByRole('button', { name: '查看全部书籍' }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.locator('[aria-current=true]')).toBeFocused()
  await page.reload()
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.locator('[data-widget="library"] > button').click()
  await open.click()
  await filters.getByRole('button', { name: /读完/ }).click()
  await expect(title).toHaveText('样书乙')
  await expect(reflection).toHaveValue('乙的感想')
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  await want.click()
  await expect(reflection).toHaveValue('甲的感想')
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await rows.locator('.life-sidebar-item__delete').press('Enter')
  await expect(panel.getByText('这个分类里还没有书')).toBeVisible()
  await expect(want).toBeFocused()
  await filters.getByRole('button', { name: /全部/ }).click()
  await expect(rows).toHaveCount(1)
  await expect(title).toHaveText('样书乙')
})

test('library: a slow import finishes without taking focus from a newer selection', async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: null })
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue()
    return route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
  await page.route('https://www.googleapis.com/books/**', route => route.fulfill({
    json: { items: [{ id: 'slow', volumeInfo: { title: '样书乙', authors: ['作者乙'], publisher: '测试出版社' } }] },
  }))
  await page.route('https://gutendex.com/**', route => route.fulfill({ json: { results: [] } }))
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('https://api.crossref.org/**', async route => {
    await pending
    await route.fulfill({ json: { message: { items: [] } } })
  })
  await page.goto('/')
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.locator('[data-widget="library"] > button').click()
  const quick = page.locator('.widget-detail .life-quick-add--library input')
  for (const letter of ['乙', '甲']) {
    await quick.fill('样书' + letter + ' / 作者' + letter)
    await quick.press('Enter')
    await expect(quick).toHaveValue('')
  }
  await page.locator('.widget-detail .life-library-open').click()
  const panel = page.locator('.life-modal__panel')
  const search = panel.locator('.life-library-search input')
  const book = (letter: string) => panel.locator('.life-sidebar-item').filter({ hasText: '样书' + letter }).locator('button').first()
  const reflection = panel.locator('textarea')
  await book('乙').click()
  await search.fill('样书乙')
  await search.press('Enter')
  const requested = page.waitForRequest('https://api.crossref.org/**')
  await panel.getByRole('button', { name: '添加', exact: true }).click()
  await requested
  await book('甲').press('Enter')
  await reflection.fill('未完')
  release()
  await expect(search).toHaveValue('')
  await expect(reflection).toBeFocused()
  await page.keyboard.insertText('待续')
  await expect(reflection).toHaveValue('未完待续')
  await book('乙').click()
  await expect(panel.getByText('测试出版社', { exact: false }).first()).toBeVisible()
  await expect(reflection).toHaveValue('')
  await book('甲').click()
  await expect(reflection).toHaveValue('未完待续')
  await expect(panel.locator('.life-sidebar-item')).toHaveCount(2)
})
