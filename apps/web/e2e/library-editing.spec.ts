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
