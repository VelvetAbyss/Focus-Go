import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const artifacts = resolve(import.meta.dirname, '../../../artifacts/fixed-dashboard-2026-11-17')
const dimensions = [[320,568],[390,844],[430,932],[568,320],[844,390],[768,1024],[1024,768],[820,1180],[1180,820],[1280,720],[1440,900],[1920,1080],[2560,1440],[960,540],[640,360],[480,270]]
// Use fresh local browser storage. All mutations below belong to this test context.
async function seed(page: Page, all: boolean) {
  await page.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
  await page.route('**/api/sync/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('workbench.ui.language', 'zh')
    localStorage.setItem('focusgo.dashboard.layoutLocked', 'true')
  })
  await page.goto('/')
  await expect(page.locator('.adaptive-widget').first()).toBeVisible()
  await page.evaluate(async ({ all }) => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const registry = await load('/src/features/dashboard/registry.tsx')
    const labs = await load('/src/features/labs/labsApi.ts')
    await labs.ensureLabsSeed()
    if (all) for (const key of ['translation', 'bazi', 'astrology', 'tarot']) await labs.installFeature(key)
    const main = registry.getDashboardCards(), life = registry.getLifeCards((key: string) => key)
    const pack = (cards: {id:string}[], cols:number) => cards.map((card, i) => ({key:card.id,x:i%3*(cols/3),y:Math.floor(i/3)*9,w:cols/3,h:8}))
    if (all) {
      const items = structuredClone((await load('/src/data/defaultDashboardLayout.ts')).DEFAULT_DASHBOARD_LAYOUT_ITEMS)
      for (const card of main) if (!items.some((item: {key:string}) => item.key === card.id)) {
        items.push({key:card.id,x:0,y:Math.max(...items.map((item: {y:number;h:number})=>item.y+item.h)),...card.defaultSize})
      }
      await (await load('/src/data/repositories/dashboardRepo.ts')).dashboardRepo.upsert({items,hiddenCardIds:[],layoutVersion:1,themeOverride:null})
      await (await load('/src/data/repositories/lifeDashboardRepo.ts')).lifeDashboardRepo.upsert({items:pack(life,24),hiddenCardIds:[]})
    }
    const taskRepo = (await load('/src/data/repositories/tasksRepo.ts')).tasksRepo
    for (const title of ['整理本周计划', '确认下一次交付时间，并向项目伙伴同步进度', '阅读与记录今天的新想法']) await taskRepo.add({ title, status:'todo', priority:'medium' })
    await (await load('/src/data/repositories/booksRepo.ts')).booksRepo.create({source:'manual',sourceId:'adaptive-test',title:'设计中的设计',authors:['原研哉'],status:'reading',progress:35,subjects:[],lastSyncedAt:Date.now()})
    ;(await load('/src/shared/prefs/dashboardLayoutLock.ts')).writeLayoutLocked(true)
  }, {all})
  await page.reload()
  await expect(page.locator('.adaptive-widget')).toHaveCount(all ? 13 : 5)
}
async function savedLayouts(page: Page) {
  return page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    return JSON.stringify({main:await (await load('/src/data/repositories/dashboardRepo.ts')).dashboardRepo.get(),life:await (await load('/src/data/repositories/lifeDashboardRepo.ts')).lifeDashboardRepo.get()})
  })
}
async function geometry(page: Page) {
  return page.evaluate(() => {
    const route = document.querySelector<HTMLElement>('.focus-shell__route-layer')!
    const board = document.querySelector<HTMLElement>('.dashboard-overview__canvas')!.getBoundingClientRect()
    const tiles = [...document.querySelectorAll<HTMLElement>('.adaptive-widget')].map(node => {
      const r = node.getBoundingClientRect()
      return {id:node.dataset.widget,w:r.width,h:r.height,inBounds:r.left>=board.left-.5&&r.top>=board.top-.5&&r.right<=board.right+.5&&r.bottom<=board.bottom+.5}
    })
    return {width:innerWidth,height:innerHeight,bodyOverflow:document.documentElement.scrollWidth>innerWidth+1,routeOverflow:route.scrollHeight>route.clientHeight+1,tiles}
  })
}

test('all 22 widgets fit phone, tablet, desktop, portrait and landscape; each opens and returns', async ({page}) => {
  await seed(page,true)
  const before = await savedLayouts(page)
  const evidence: unknown[]=[]
  for (const [tab,count] of [['专注',13],['生活',9]] as const) {
    await page.getByRole('tab',{name:tab,exact:true}).click()
    await expect(page.locator('.adaptive-widget')).toHaveCount(count)
    for (const [width,height] of dimensions) {
      await page.setViewportSize({width,height})
      await page.waitForTimeout(180)
      // A resize can still be waiting on ResizeObserver when switching tabs.
      await expect.poll(async () => {
        const { tiles } = await geometry(page)
        return tiles.length === count && tiles.every(tile => tile.inBounds)
      }, { message: `${tab} ${width} off canvas` }).toBe(true)
      const result=await geometry(page)
      evidence.push({tab,...result})
      expect(result.bodyOverflow,`${tab} ${width} horizontal overflow`).toBe(false)
      expect(result.routeOverflow,`${tab} ${width} page scroll`).toBe(false)
      expect(result.tiles.every(tile=>tile.inBounds),`${tab} ${width} off canvas`).toBe(true)
      expect(result.tiles.every(tile=>tile.w>=43 && tile.h>=43),`${tab} ${width}×${height} touch size ${JSON.stringify(result.tiles)}`).toBe(true)
    }
    await page.setViewportSize({width:390,height:844})
    const ids=await page.locator('.adaptive-widget').evaluateAll(nodes=>nodes.map(node=>(node as HTMLElement).dataset.widget!))
    for (const id of ids) {
      const trigger=page.locator(`[data-widget="${id}"] > button`)
      await trigger.click()
      const detail=page.locator('.widget-detail')
      await expect(detail).toBeVisible()
      await expect(detail.locator('.adaptive-widget__host')).not.toBeEmpty()
      const bounds=await detail.boundingBox()
      expect(bounds!.x).toBeGreaterThanOrEqual(-1)
      expect(bounds!.width).toBeLessThanOrEqual(391)
      for (const [width,height] of [[320,568],[844,390],[390,844]]) {
        await page.setViewportSize({width,height})
        await page.waitForTimeout(100)
        const overflow=await detail.locator('.widget-detail__body').evaluate(node=>node.scrollWidth>node.clientWidth+1)
        expect(overflow,`${id} detail overflows at ${width}×${height}`).toBe(false)
      }
      await detail.locator('[data-widget-close]').click()
      await expect(detail).toBeHidden()
      await expect(trigger).toBeFocused()
    }
  }
  expect(await savedLayouts(page)).toEqual(before)
  mkdirSync(artifacts,{recursive:true})
  writeFileSync(resolve(artifacts,'geometry.json'),JSON.stringify(evidence,null,2))
})

test('drafts survive detail, nested editors, rotation, and returning to the overview', async ({page}) => {
  await seed(page,true)
  await page.setViewportSize({width:390,height:844})
  await page.locator('[data-widget="translation"] > button').click()
  const editor=page.locator('.widget-detail textarea').first()
  await editor.fill('请保留这一段未提交的翻译草稿。')
  await page.setViewportSize({width:844,height:390})
  await expect(editor).toHaveValue('请保留这一段未提交的翻译草稿。')
  await page.locator('.widget-detail [data-widget-close]').click()
  await page.locator('[data-widget="translation"] > button').click()
  await expect(editor).toHaveValue('请保留这一段未提交的翻译草稿。')
  await expect(page.locator('.widget-detail [data-widget-close]')).toBeFocused()
  await page.locator('.widget-detail [data-widget-close]').click()
  await page.getByRole('tab',{name:'生活',exact:true}).click()
  await page.setViewportSize({width:390,height:844})
  await page.locator('[data-widget="library"] > button').click()
  await page.locator('.widget-detail').getByRole('heading', { name: '书库', exact: true }).click()
  const nested=page.locator('.life-modal__panel')
  await expect(nested).toBeVisible()
  const search=nested.locator('input').first()
  await search.fill('触屏输入草稿')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('触屏输入草稿')
  await expect(nested.locator('..')).toHaveClass(/dialog--visible/)
  await nested.evaluate(el=>Promise.all(el.parentElement!.getAnimations({subtree:true}).map(animation=>animation.finished)))
  await page.screenshot({path:resolve(artifacts,'phone-library-editor.png')})
  await page.keyboard.press('Escape')
  await expect(nested).toBeHidden()
  await expect(page.locator('.widget-detail')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.widget-detail')).toBeHidden()
  const noteEntry=page.locator('#fg-notes-paper-stack')
  await expect(noteEntry).toBeVisible()
  await noteEntry.click()
  const noteEditor=page.locator('#fg-notes-note-text')
  await expect(noteEditor).toBeVisible()
  await noteEditor.fill('手机上的便签仍然可以编辑')
  await expect(noteEditor).toHaveValue('手机上的便签仍然可以编辑')
  await page.locator('#fg-notes-note-detail').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  await page.screenshot({path:resolve(artifacts,'phone-quick-note.png')})
})

test('default desktop task cards and mobile summaries retain the working data', async ({page}) => {
  await seed(page,false)
  await page.setViewportSize({width:1920,height:1080})
  await expect(page.locator('[data-widget="tasks"]')).toHaveAttribute('data-mode','full')
  await expect(page.locator('[data-widget="tasks"] .task-card-shell')).toHaveCount(3)
  await expect(page.locator('[data-widget="tasks"] .task-card-shell').first()).toBeVisible()
  mkdirSync(artifacts,{recursive:true})
  await page.screenshot({path:resolve(artifacts,'desktop.png')})
  await page.setViewportSize({width:390,height:844})
  await expect(page.locator('[data-widget="tasks"]')).toHaveAttribute('data-mode','summary')
  await expect(page.locator('[data-widget="tasks"] .widget-glance__value')).toHaveText('3')
  await expect(page.locator('[data-widget="tasks"] .widget-glance__list > span')).toHaveCount(3)
  await expect(page.locator('[data-widget="tasks"] .widget-glance__detail')).toHaveText('未完成')
  await page.screenshot({path:resolve(artifacts,'phone-focus.png')})
  await page.getByRole('tab',{name:'生活',exact:true}).click()
  await expect(page.locator('[data-widget="library"] .widget-glance__value')).toHaveText('1')
  await page.screenshot({path:resolve(artifacts,'phone-life.png')})
  await page.setViewportSize({width:820,height:1180})
  await page.screenshot({path:resolve(artifacts,'tablet-life.png')})
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('tab',{name:'专注',exact:true}).click()
  await page.locator('[data-widget="tasks"] > button').click()
  await page.locator('.widget-detail .tasks-fg__input').fill('触屏创建的任务')
  await page.locator('.widget-detail .tasks-fg__add-btn').click()
  await expect(page.locator('.widget-detail .task-card-shell').filter({hasText:'触屏创建的任务'})).toBeVisible()
  await page.locator('.widget-detail [data-widget-close]').click()
  await expect(page.locator('[data-widget="tasks"] .widget-glance__value')).toHaveText('4')
})

async function seedForecast(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 10, 17, 14, 20))
  const forecastURL = 'https://api.open-meteo.com/v1/forecast?**'
  await page.addInitScript(() => {
    localStorage.setItem('focusgo.dashboard.headerScene', JSON.stringify({ mode: 'desk' }))
    localStorage.setItem('workbench.weather.autoLocation', 'false')
  })
  await page.route(forecastURL, route => route.fulfill({
    json: {
      current: {
        time: '2026-11-17T14:20', temperature_2m: 13, weather_code: 1, is_day: 1,
        apparent_temperature: 12, relative_humidity_2m: 64, wind_speed_10m: 8,
      },
      daily: {
        time: ['2026-11-17', '2026-11-18', '2026-11-19'],
        weather_code: [1, 61, 2],
        temperature_2m_max: [15, 17, 18],
        temperature_2m_min: [10, 11, 12],
        precipitation_probability_max: [0, 80, 20],
      },
    },
  }))
  await seed(page, false)
  return forecastURL
}

test('short desktop weather and pay cards keep their own controls and content', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 928 })
  const forecastURL = await seedForecast(page)
  await page.evaluate(async () => {
    const dashboardPath = '/src/data/repositories/dashboardRepo.ts'
    const salaryPath = '/src/features/salary/salaryStorage.ts'
    const { dashboardRepo } = await import(/* @vite-ignore */ dashboardPath)
    const { writeSalaryState } = await import(/* @vite-ignore */ salaryPath)
    // Match the reported three-column layout with two three-row cards.
    await dashboardRepo.upsert({
      items: [
        { key: 'salary-earned', x: 0, y: 0, w: 3, h: 3 },
        { key: 'world_clock', x: 0, y: 3, w: 3, h: 6 },
        { key: 'tasks', x: 3, y: 0, w: 6, h: 9 },
        { key: 'weather', x: 9, y: 0, w: 3, h: 3 },
        { key: 'widget-todos', x: 9, y: 3, w: 3, h: 6 },
      ],
      hiddenCardIds: ['spend', 'task-progress-summary'], layoutVersion: 1, themeOverride: null,
    })
    writeSalaryState({
      settings: {
        monthlySalary: 12_000, currency: 'CNY', workStart: 540, workEnd: 1080,
        lunch: { start: 720, end: 780 }, workdays: [1, 2, 3, 4, 5], payday: 30,
        followCnHolidays: false,
      },
      breaks: [], wishlist: [], activeBreakStartAt: null,
    })
  })
  await page.reload()
  await expect(page.locator('.adaptive-widget')).toHaveCount(5)
  const weather = page.locator('[data-widget="weather"]')
  const pay = page.locator('[data-widget="salary-earned"]')
  const forecast = weather.getByRole('tablist', { name: '三日预报' })
  const refreshWeather = weather.getByRole('button', { name: '重新加载天气' })
  const paySettings = pay.getByRole('button', { name: '计薪设置' })
  const before = await savedLayouts(page)

  for (const [width, height] of [[1920, 928], [1920, 872], [1440, 900], [1440, 840]]) {
    await test.step(`Both cards fit at ${width}×${height}`, async () => {
      await page.setViewportSize({ width, height })
      await expect(weather.locator('.weather-sky')).toBeInViewport()
      await expect(forecast).toBeInViewport({ ratio: 1 })
      await expect(pay.locator('.salary-earned__amount')).toBeInViewport({ ratio: 1 })
      await expect(pay.getByText(/^今日预计/)).toBeInViewport({ ratio: 1 })
      await expect(pay.getByText(/距发薪/)).toBeInViewport({ ratio: 1 })
      await expect(paySettings).toBeInViewport({ ratio: 1 })
      expect((await geometry(page)).routeOverflow).toBe(false)
    })
  }
  await page.setViewportSize({ width: 1920, height: 928 })
  await expect(pay.locator('.salary-earned__meter')).toBeInViewport({ ratio: 1 })
  await expect(pay.locator('.salary-grid--day')).toHaveCount(0)
  await pay.locator('.adaptive-widget__expand').click()
  await expect(page.locator('.widget-detail .salary-grid--day')).toBeInViewport({ ratio: 1 })
  await page.locator('.widget-detail [data-widget-close]').click()
  const tomorrow = forecast.getByRole('tab', { name: /^明天/ })
  await tomorrow.click()
  await expect(tomorrow).toHaveAttribute('aria-selected', 'true')
  await expect(weather.locator('.weather-card__temp-value')).toHaveText('17')
  // A composited sky can repaint independently of the card's overflow clip.
  const corners = await weather.evaluate(widget => {
    const radius = (el: Element, pseudo?: string) => getComputedStyle(el, pseudo).borderRadius
    const sky = widget.querySelector('.weather-sky')!
    return {
      card: radius(widget.querySelector('.weather-card')!),
      layers: [
        radius(widget),
        radius(widget.querySelector('.adaptive-widget__inline')!),
        radius(sky),
        radius(sky.querySelector('canvas')!),
        radius(sky, '::after'),
      ],
    }
  })
  expect(parseFloat(corners.card)).toBeGreaterThan(0)
  expect(new Set(corners.layers)).toEqual(new Set([corners.card]))
  await Promise.all([page.waitForResponse(forecastURL), refreshWeather.click()])
  await paySettings.click()
  const payDialog = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: '计薪设置', exact: true }),
  })
  await expect(payDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(payDialog).toBeHidden()

  for (const [width, height] of [[390, 844], [820, 1180]]) {
    await page.setViewportSize({ width, height })
    await expect(weather.getByRole('button', { name: '展开天气', exact: true })).toBeVisible()
    await expect(weather.locator('.weather-card')).toBeHidden()
    await expect(pay.locator('.salary-card--earned')).toBeHidden()
  }
  await page.setViewportSize({ width: 1920, height: 928 })
  await expect(tomorrow).toHaveAttribute('aria-selected', 'true')
  expect(await savedLayouts(page)).toEqual(before)
})

test('six widgets stay usable on a short laptop without scrolling the desk', async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 748 })
  await seedForecast(page)
  // The default desk has an even shorter weather slot above the clock and routines.
  await expect(page.locator('.adaptive-widget[data-mode="full"]')).toHaveCount(5)
  await expect(page.locator('.weather-card__days')).toBeInViewport({ ratio: 0.99, timeout: 20_000 })
  await expect(page.locator('.recap-grid')).toBeInViewport({ ratio: 0.99, timeout: 20_000 })
  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { dashboardRepo } = await load('/src/data/repositories/dashboardRepo.ts')
    await dashboardRepo.upsert({
      items: [
        { key: 'tasks', x: 0, y: 0, w: 7, h: 9 },
        { key: 'weather', x: 7, y: 0, w: 5, h: 3 },
        { key: 'world_clock', x: 7, y: 3, w: 2, h: 3 },
        { key: 'widget-todos', x: 9, y: 3, w: 3, h: 3 },
        { key: 'salary-earned', x: 7, y: 6, w: 2, h: 3 },
        { key: 'spend', x: 9, y: 6, w: 3, h: 3 },
      ],
      hiddenCardIds: ['task-progress-summary'], layoutVersion: 1, themeOverride: null,
    })
    const { writeSalaryState } = await load('/src/features/salary/salaryStorage.ts')
    writeSalaryState({
      settings: {
        monthlySalary: 12_000, currency: 'CNY', workStart: 540, workEnd: 1080,
        lunch: { start: 720, end: 780 }, workdays: [1, 2, 3, 4, 5], payday: 30, followCnHolidays: false,
      },
      breaks: [], wishlist: [], activeBreakStartAt: null,
    })
    const { widgetTodoRepo } = await load('/src/data/repositories/widgetTodoRepo.ts')
    await widgetTodoRepo.add({ scope: 'day', title: '阅读日报', done: false, priority: 'medium' })
  })
  await page.reload()
  await expect(page.locator('.adaptive-widget')).toHaveCount(6)
  const before = await savedLayouts(page)
  await expect(page.locator('.wc-rows .wc-row')).toHaveCount(3, { timeout: 20_000 })
  const routines = page.locator('[data-widget="widget-todos"]')
  const spend = page.locator('[data-widget="spend"]')
  for (const [width, height] of [[1512, 748], [1440, 720], [1512, 768], [1902, 921], [1920, 928], [2048, 1152]]) {
    await page.setViewportSize({ width, height })
    await expect(page.locator('.adaptive-widget[data-mode="full"]')).toHaveCount(6)
    for (const selector of [
      '.weather-card__refresh', '.weather-card__days', '.wc-globe', '.wc-rows__list',
      '.salary-earned__meter', '.salary-earned__foot', '.salary-earned__countdown',
      '.widget-todos__tabs', '.widget-todos__item', '.widget-todos-card .tasks-fg__add-btn',
      '.spend-fg__tabs', '.spend__amount-row--main', '.spend__form',
      '.wc-rows .wc-row:last-child .wc-strip', '.salary-earned__countdown > span:last-child',
    ]) {
      await expect(page.locator(selector).first()).toBeInViewport({ ratio: 0.99 })
    }
    // All controls can intersect the viewport and still overlap each other.
    await expect.poll(() => page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const clock = '[data-widget="world_clock"]'
      const globe = box('.wc-globe__icon')
      const lastStrip = box('.wc-rows .wc-row:last-child .wc-strip')
      const routineInset = box('[data-widget="widget-todos"]').bottom - box('.widget-todos-card .tasks-workspace-composer-field').bottom
      const spendInset = box('[data-widget="spend"]').bottom - box('.spend__form').bottom
      return {
        clockTitleClear: globe.right <= box(clock + ' .card__title').left && globe.bottom <= box('.wc-axis').top,
        clockRowsDistributed: box(clock).bottom - lastStrip.bottom < 32,
        spendTitleClear: box('[data-widget="spend"] .card__title').right < box('.spend-fg__tabs').left,
        alignedForms: Math.abs(routineInset - spendInset) <= 2,
        countdownFits: box('.salary-earned__countdown').bottom <= box('[data-widget="salary-earned"]').bottom - 4,
      }
    })).toEqual({
      clockTitleClear: true, clockRowsDistributed: true, spendTitleClear: true, alignedForms: true, countdownFits: true,
    })
    const bounds = await geometry(page)
    expect(bounds.tiles.every(tile => tile.inBounds)).toBe(true)
    expect(bounds.bodyOverflow || bounds.routeOverflow).toBe(false)
  }
  await page.setViewportSize({ width: 1512, height: 748 })
  await page.locator('.weather-card__day').nth(1).click()
  await expect(page.locator('.weather-card__temp-value')).toHaveText('17')
  await page.locator('.wc-add-icon-btn').click()
  await page.locator('.wc-composer__input').fill('Tokyo')
  await expect(page.locator('.wc-composer__suggestion').first()).toBeInViewport({ ratio: 0.95 })
  await page.locator('.wc-composer__dismiss').click()
  await routines.getByRole('tab').last().click()
  await expect(routines.locator('input[type="date"]')).toBeInViewport({ ratio: 0.99 })
  await routines.getByRole('tab').first().click()
  await spend.locator('.spend__form input').fill('午餐 28')
  await spend.getByRole('tab').last().click()
  await expect(spend.locator('.spend__trend')).toBeInViewport({ ratio: 0.99 })
  await spend.getByRole('tab').first().click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.widget-glance')).toHaveCount(6)
  await page.setViewportSize({ width: 1512, height: 748 })
  await expect(spend.locator('.spend__form input')).toHaveValue('午餐 28')
  expect(await savedLayouts(page)).toEqual(before)
})

test('Life keeps all tools inline on a laptop and preserves a quick-add draft', async ({ page }) => {
  await seed(page, true)
  await page.getByRole('tab', { name: '生活', exact: true }).click()
  await page.setViewportSize({ width: 1512, height: 748 })
  const draft = page.locator('.life-quick-add--library input')
  await draft.fill('未提交的书名')
  const saved = await savedLayouts(page)
  for (const [width, height] of [[1512, 748], [1440, 720]]) {
    await page.setViewportSize({ width, height })
    await expect(page.locator('.adaptive-widget[data-mode="full"]')).toHaveCount(9)
    for (const selector of [
      '.life-quick-add--library input', '.life-quick-add--media input', '.life-person-relation select',
      '.life-tile__metrics > div:last-child', '.life-trip-empty button:last-child',
      '[data-widget=podcast_card] .life-card-empty button', '[data-widget=subscriptions_card] .life-card-empty button',
      '.fx-card__meta', '.life-card--stocks .life-card__stats',
    ]) {
      await expect(page.locator(selector).first()).toBeInViewport({ ratio: .99 })
    }
    const bounds = await geometry(page)
    expect(bounds.tiles.every(tile => tile.inBounds)).toBe(true)
    expect(bounds.bodyOverflow || bounds.routeOverflow).toBe(false)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.widget-glance')).toHaveCount(9)
  await page.setViewportSize({ width: 1512, height: 748 })
  await expect(draft).toHaveValue('未提交的书名')
  expect(await savedLayouts(page)).toEqual(saved)
})

test('News pages through whole sources without scrolling the dashboard', async ({ page }) => {
  const ids = ['zhihu', 'weibo', 'baidu', 'toutiao', 'bilibili', 'hackernews', 'github']
  const sources = ids.map((id, index) => ({
    id, name: id, category: index < 4 ? 'hot' : 'tech', type: 'hottest', interval: 60000,
    home: 'https://example.com', accent: '#425160',
  }))
  await page.route('**/news/sources', route => route.fulfill({ json: { sources } }))
  await page.route('**/news/source?**', route => route.fulfill({ json: {
    status: 'success', id: new URL(route.request().url()).searchParams.get('id'), updatedTime: Date.now(),
    items: Array.from({ length: 20 }, (_, id) => ({ id: String(id), title: '一条足够长的双行新闻标题，用于检查跨行文字在调整视口大小后仍在卡片内', extra: { info: '最新消息' }, url: 'https://example.com' })),
  } }))
  await page.route('**/api/auth/**', route => route.fulfill({ contentType: 'application/json', body: 'null' }))
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
  await page.goto('/')
  await page.getByRole('tab', { name: '资讯', exact: true }).click()
  const grid = page.locator('.news-dashboard__grid')
  const cards = grid.locator('.news-card')
  await expect(cards).toHaveCount(ids.length, { timeout: 30000 })
  const pager = page.locator('.news-dashboard__pager')
  const next = pager.getByRole('button').last()
  const prev = pager.getByRole('button').first()
  for (const [width, height] of [[1512, 748], [1440, 720]]) {
    await page.setViewportSize({ width, height })
    await expect(pager).toHaveText('1–3 / 7')
    await expect(cards.nth(2)).toBeInViewport({ ratio: .99 })
    await expect(cards.nth(3)).not.toBeInViewport()
    await expect(grid).toBeInViewport({ ratio: .99 })
    await expect(cards.first().locator('li').first()).toBeInViewport({ ratio: .99 })
    const route = page.locator('.focus-shell__route-layer')
    expect(await route.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  }
  await next.click()
  await expect(pager).toHaveText('4–6 / 7')
  await expect(cards.nth(5)).toBeInViewport({ ratio: .99 })
  await next.click()
  await expect(cards.last().locator('li').first()).toBeInViewport({ ratio: .99 })
  await expect(next).toBeDisabled()
  await prev.click()
  await expect(pager).toHaveText('4–6 / 7')
  await expect(cards.nth(3)).toBeInViewport({ ratio: .99 })
  await page.locator('.news-dashboard__filters').getByRole('tab', { name: '科技' }).click()
  await expect(cards).toHaveCount(3)
  await expect(cards.first()).toBeInViewport({ ratio: .99 })
  await expect(pager).toHaveCount(0)
  await page.locator('.news-dashboard__actions [aria-expanded]').click()
  await expect(page.locator('.news-dashboard__manager')).toBeInViewport({ ratio: .99 })
  await expect(grid).toBeHidden()
  await page.locator('.news-dashboard__actions [aria-expanded]').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(pager).toHaveText('1 / 3')
  await next.click()
  await expect(cards.nth(1)).toBeInViewport({ ratio: .99 })
})

test('dashboard lighting follows the theme without moving widgets or overriding ambient scenes', async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 748 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await seedForecast(page)
  const shell = page.locator('.focus-shell')
  const tile = page.locator('.adaptive-widget').first()
  const shadows = () => tile.evaluate(el => getComputedStyle(el).boxShadow)
  const boxes = () => page.locator('.dash-header, .adaptive-widget').evaluateAll(nodes =>
    nodes.map(el => el.getBoundingClientRect().toJSON()))
  const chooseTheme = (mode: 'light' | 'dark') => page.evaluate(async theme => {
    const path = '/src/shared/theme/theme.ts'
    const { applyTheme } = await import(/* @vite-ignore */ path)
    applyTheme(theme)
  }, mode)
  const openLight = async () => {
    await page.locator('.dash-scene-picker').click()
    await page.getByText('工作区光影', { exact: true }).click()
  }
  const angle = page.getByRole('slider', { name: '来光方向' })
  const strength = page.getByRole('slider', { name: '光照强度' })
  const saved = await savedLayouts(page)
  const before = await boxes()
  const dayShadow = await shadows()
  expect(dayShadow).not.toBe('none')
  await openLight()
  await angle.press('End')
  await expect(angle).toHaveValue('75')
  await expect.poll(shadows).not.toBe(dayShadow)
  await strength.press('Home')
  await expect(shell).not.toHaveAttribute('data-dashboard-light')
  await expect.poll(shadows).toBe('none')
  expect(await boxes()).toEqual(before)
  const deskColor = () => page.locator('.focus-shell__main').evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.fillStyle = getComputedStyle(el).backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data)
  })
  const flat = await deskColor()
  await strength.press('ArrowRight')
  await expect(strength).toHaveValue('1')
  await expect(shell).toHaveAttribute('data-dashboard-light', 'light')
  expect((await deskColor()).every((v, i) => Math.abs(v - flat[i]) <= 2)).toBe(true)
  await strength.press('End')
  await page.keyboard.press('Escape')
  await chooseTheme('dark')
  await expect(shell).toHaveAttribute('data-dashboard-light', 'dark')
  await openLight()
  await expect(angle).toHaveValue('-38')
  await expect(strength).toHaveValue('108')
  await page.getByRole('button', { name: '重置光影' }).click()
  await page.keyboard.press('Escape')
  expect(await boxes()).toEqual(before)

  await page.reload()
  await expect(shell).toHaveAttribute('data-dashboard-light', 'light')
  await openLight()
  await expect(angle).toHaveValue('75')
  await expect(strength).toHaveValue('135')
  await page.getByRole('button', { name: '重置光影' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(shadows).toBe(dayShadow)
  expect(await savedLayouts(page)).toEqual(saved)
  await shell.evaluate(el => el.setAttribute('data-ambient-scene', 'window-light'))
  await expect.poll(shadows).toBe('none')
  await shell.evaluate(el => el.setAttribute('data-ambient-scene', 'idle'))
  await page.evaluate(() => document.documentElement.setAttribute('data-theme-pack-preview', 'preview'))
  await expect.poll(shadows).toBe('none')
})

test('default dashboard keeps the weekly legend and the input shimmer inside their surfaces', async ({ page }) => {
  await page.setViewportSize({ width: 1408, height: 1060 })
  await page.addInitScript(() => {
    localStorage.setItem('workbench.ui.language', 'zh')
    localStorage.setItem('workbench.weather.autoLocation', 'false')
  })
  await page.route('**/api/auth/**', route => route.fulfill({ json: null }))
  await page.route('https://**', route => route.abort())
  await page.goto('/')
  const legend = page.locator('.recap-legend')
  const shimmer = page.locator('.tasks-fg__hero-shimmer')
  for (const [width, height] of [[1408, 1060], [1512, 748], [1920, 928]]) {
    await page.setViewportSize({ width, height })
    await expect(legend).toBeInViewport({ ratio: 1 })
    await expect.poll(() => legend.evaluate(el => {
      const body = el.closest('.recap-card__scroll')!
      return body.scrollHeight - body.clientHeight
    })).toBeLessThanOrEqual(1)
    expect(await shimmer.evaluate(el => {
      const field = el.closest('.tasks-workspace-composer-field')
      if (!field) return false
      const outline = field.getBoundingClientRect()
      const sheen = el.getBoundingClientRect()
      return sheen.top >= outline.top && sheen.right <= outline.right && sheen.bottom <= outline.bottom &&
        sheen.left >= outline.left && parseFloat(getComputedStyle(el).borderRadius) > 0
    })).toBe(true)
  }
})

test('workspace lighting survives direct entry, navigation and a theme change away from the dashboard', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 866 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await context.route('**/api/auth/**', route => route.fulfill({ json: null }))
  await context.route('https://**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('workbench.ui.language', 'zh')
    localStorage.setItem('focusgo.theme', 'light')
    localStorage.setItem('focusgo.dashboard.light.light', JSON.stringify({ angle: 45, strength: 88 }))
  })

  // Enter a lazy route without first loading the dashboard bundle.
  await page.goto('/tasks')
  const shell = page.locator('.focus-shell')
  const main = page.locator('.focus-shell__main')
  const tasks = page.locator('.tasks-page')
  await expect(tasks).toBeVisible()
  await expect(shell).toHaveAttribute('data-dashboard-light', 'light')
  await expect(shell).toHaveCSS('--desk-power', '0.88')
  await expect(main).toHaveCSS('background-image', /radial-gradient/)
  const initial = await main.evaluate(el => getComputedStyle(el).backgroundImage)
  const go = async (url: string, selector: string) => {
    await page.locator('.focus-sidebar a[href="' + url + '"]').click()
    await expect(page.locator(selector).first()).toBeVisible()
    await expect(main).toHaveCSS('background-image', initial)
  }
  await go('/', '.dash-scene-picker')
  await go('/calendar', '.calendar-month-grid')
  await expect(page.locator('.calendar-month-grid')).not.toHaveCSS('box-shadow', 'none')
  await go('/note', '.note-page')
  await go('/diary', '.diary-page')
  await go('/focus', '.focus-zip-app')
  await go('/trips', '.trips-journal')
  await go('/timeline', '.timeline-page')
  await go('/tasks', '.tasks-page')

  await page.getByRole('switch', { name: '夜间模式' }).click()
  await expect(shell).toHaveAttribute('data-dashboard-light', 'dark')
  await expect(shell).toHaveCSS('--desk-power', '1.08')
  await expect(main).not.toHaveCSS('background-image', initial)
  await expect(main).toHaveCSS('background-image', /radial-gradient/)

  // The route can hide the entire gradient even when the shell is illuminated.
  await expect(tasks).toHaveCSS('background-color', /(?:rgba\(0, 0, 0, 0\)|\/ 0\))$/)

  // An adjustment in a second window must reach an already open task list.
  const other = await context.newPage()
  await other.goto('/')
  await other.locator('.dash-scene-picker').click()
  await other.getByText('工作区光影', { exact: true }).click()
  const strength = other.getByRole('slider', { name: '光照强度' })
  await strength.press('Home')
  await expect(shell).not.toHaveAttribute('data-dashboard-light')
  await expect(main).not.toHaveCSS('background-image', /radial-gradient/)
  await other.getByRole('button', { name: '重置光影' }).click()
  await expect(shell).toHaveAttribute('data-dashboard-light', 'dark')
  await expect(main).toHaveCSS('background-image', /radial-gradient/)
  await other.close()
})
