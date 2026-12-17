import { test, expect, openPage, idOf, body, call, show, mapChecks } from './fixture'

test('parallel pages: three fit, the fourth collapses the first into a spine, closing restores', async ({ app: page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await show(page, 'pages')
  await openPage(page, 'Projektit')
  const pane = (i: number) => page.locator('.pane').nth(i)
  await pane(0).locator('.sub', { hasText: 'Mökkiremontti' }).first().locator('.subh button').last().click()
  await pane(1).locator('.sub', { hasText: 'Sähkösuunnitelma' }).first().locator('.subh button').last().click()
  await expect(page.locator('.pane')).toHaveCount(3)
  await expect(page.locator('.spine')).toHaveCount(0)
  await pane(2).locator('a.wl', { hasText: 'Budjetti 2027' }).first().click()
  await expect(page.locator('.pane')).toHaveCount(3)
  await expect(page.locator('.spine')).toHaveCount(1)
  await page.locator('.pane').last().getByRole('button', { name: 'Close page' }).click()
  await expect(page.locator('.spine')).toHaveCount(0)
  await expect(page.locator('.pane')).toHaveCount(3)
})

test('the + in the page tree creates the page at that place in the tree and in the parent text', async ({ app: page }) => {
  const parent = await idOf('Mökkiremontti')
  const before = await idOf('Materiaalit')
  await openPage(page, 'Mökkiremontti')
  await page.locator(`.side [data-gp="${parent}"][data-gb="${before}"] .szb`).first().click({ force: true })
  const title = page.locator('.pane').last().locator('.phead [contenteditable=true], .phead h2[contenteditable]').first()
  await expect(title).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Laattavalinnat')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await body('Mökkiremontti')).indexOf('Laattavalinnat')).toBeGreaterThan(0)
  const b = await body('Mökkiremontti')
  expect(b.indexOf('Laattavalinnat')).toBeLessThan(b.indexOf('|Materiaalit]]'))
  expect(b.indexOf('Laattavalinnat')).toBeGreaterThan(b.indexOf('|Sähkösuunnitelma]]'))
  await expect(page.locator('.side .sr', { hasText: 'Laattavalinnat' })).toBeVisible()
})

test('map: hierarchy, network and own layout, and the same data gives the same map after a restart', async ({ app: page }) => {
  await show(page, 'map')
  const legend = page.locator('.dmap .legend')
  await mapChecks(page, { hier: true, net: false, own: false })
  await expect(legend).toContainText('subpage')
  await expect(legend).not.toContainText('reference')
  await mapChecks(page, { hier: true, net: true, own: false })
  await expect(legend).toContainText('reference')
  await mapChecks(page, { hier: true, net: true, own: true })
  await expect(legend).toContainText(/drag/i)
  await mapChecks(page, { hier: false, net: true, own: false })
  await expect(legend).not.toContainText('subpage')
  await page.waitForTimeout(500)
  const at = () => page.evaluate(() => ['Mökkiremontti', 'Neuroverkot', 'Talous'].map((t) => (window as any).__mkMap.at(t)))
  const a = await at()
  expect(a.every((p: any) => Array.isArray(p))).toBe(true)
  await page.reload()
  await expect(page.locator('.dmap canvas')).toBeVisible()
  await page.waitForTimeout(500)
  expect(await at()).toEqual(a)
})

test('search: conditions work and combine', async ({ app: page }) => {
  await show(page, 'search')
  const titles = async (q: string) => {
    await page.locator('.dsearch input').fill(q)
    await page.waitForTimeout(400)
    return (await page.locator('.ddrop .dhit b').allTextContents()).map((x) => x.trim())
  }
  expect(await titles('under:Mökkiremontti #sähkö')).toEqual(['Sähkösuunnitelma'])
  expect(await titles('"kuusi ryhmää"')).toEqual(['Sähkösuunnitelma'])
  expect(await titles('ryhmä')).toContain('Sähkösuunnitelma') // inflected form
  expect(await titles('link:Neuroverkot')).toEqual(expect.arrayContaining(['Lineaarialgebra']))
  expect(await titles('remontti -mökki')).not.toContain('Mökkiremontti')
  await titles('budjetti')
  await expect(page.locator('.dhit').first().locator('.snip mark').first()).toBeVisible()
  await expect(page.locator('.dhit').first().locator('.why')).toContainText('title')
  await page.locator('.dhit').first().click()
  await expect(page.locator('.pane').last().locator('.phead')).toContainText('Budjetti 2027')
})

test('narrow window shows the phone layout with the floating +', async ({ app: page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  for (const v of ['pages', 'tree', 'map', 'search']) {
    await page.locator(`[data-tab=${v}]`).click()
    await expect(page.locator('.tabs')).toBeInViewport()
  }
  await page.locator('[data-tab=tree]').click()
  await expect(page.locator('.fab')).toBeVisible()
  await expect(page.locator('.side')).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('theme and language change at once and survive a restart', async ({ app: page }) => {
  await show(page, 'settings')
  await page.getByRole('button', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('#lang').selectOption('fi')
  await expect(page.locator('.dside .dfoot')).toContainText('Asetukset')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.dside .dfoot')).toContainText('Asetukset')
  const s = await call('app_info')
  expect(JSON.stringify(s)).toContain('"theme":"dark"')
})

test('map: pinch with two fingers zooms', async ({ app: page }) => {
  await show(page, 'map')
  await page.waitForTimeout(500)
  const dist = async () => {
    const [a, b] = await page.evaluate(() => ['Projektit', 'Opiskelu'].map((t) => (window as any).__mkMap.at(t)))
    return Math.hypot(a[0] - b[0], a[1] - b[1])
  }
  const d0 = await dist()
  const box = (await page.locator('.dmap canvas').boundingBox())!
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: string, s: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              { x: cx - s, y: cy, id: 1 },
              { x: cx + s, y: cy, id: 2 },
            ],
    })
  await touch('touchStart', 40)
  for (let s = 50; s <= 160; s += 10) await touch('touchMove', s)
  await touch('touchEnd', 0)
  await page.waitForTimeout(300)
  expect(await dist()).toBeGreaterThan(d0 * 2)
})

test('the connecting line follows when the page is scrolled', async ({ app: page }) => {
  // make the first page long enough to scroll
  const id = await idOf('Sähkösuunnitelma')
  const p = await call('page_get', { id })
  const filler = Array.from({ length: 40 }, (_, i) => `Täyterivi ${i + 1}.`).join('\n\n')
  await call('page_save', { id, body: filler + '\n\n' + p.body, baseHash: p.hash })
  await show(page, 'pages')
  await openPage(page, 'Sähkösuunnitelma')
  const first = page.locator('.pane').last()
  await first.locator('a.wl', { hasText: 'Budjetti 2027' }).first().scrollIntoViewIfNeeded()
  await first.locator('a.wl', { hasText: 'Budjetti 2027' }).first().click()
  await expect(page.locator('.pane')).toHaveCount(2)
  const line = page.locator('.conn-svg path').first()
  await expect(line).toHaveCount(1)
  const d0 = await line.getAttribute('d')
  await page.locator('.pane').first().locator('.ps').evaluate((el) => el.scrollBy(0, -80))
  await expect.poll(() => line.getAttribute('d')).not.toBe(d0)
  // the line starts at the link's new place
  const link = (await page.locator('.pane').first().locator('a.wl', { hasText: 'Budjetti 2027' }).first().boundingBox())!
  const start = (await line.getAttribute('d'))!.match(/M\s*([\d.]+)[ ,]([\d.]+)/)!
  const svg = (await page.locator('.conn-svg').boundingBox())!
  expect(Math.abs(svg.y + parseFloat(start[2]) - (link.y + link.height / 2))).toBeLessThan(20)
})

test('map: the checkboxes start folded, show the choice, and are remembered', async ({ app: page }) => {
  await show(page, 'map')
  const exp = page.locator('.dside button.dexp')
  await expect(exp).toHaveAttribute('aria-expanded', 'false')
  // first run: hierarchy and network
  await expect(page.locator('.dside .dsum')).toHaveText('Hierarchy + Network')
  await mapChecks(page, { hier: true, net: false, own: true })
  await page.reload()
  await expect(exp).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.dside .dsum')).toHaveText('Hierarchy + Own layout')
  await exp.click()
  const boxes = page.locator('.dside .dchk input')
  await expect(boxes.nth(0)).toBeChecked()
  await expect(boxes.nth(1)).not.toBeChecked()
  await expect(boxes.nth(2)).toBeChecked()
})

test('map: limited to one branch from the tree menu, and back to the whole map', async ({ app: page }) => {
  await show(page, 'map')
  const all = await page.evaluate(() => ['Projektit', 'Opiskelu', 'Neuroverkot'].map((t) => (window as any).__mkMap.at(t)))
  expect(all.every((p: any) => Array.isArray(p))).toBe(true)
  await page.locator('.side .sr', { hasText: 'Opiskelu' }).first().click({ button: 'right' })
  await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Show only this branch on the map' }).click()
  await expect(page.locator('.mscope')).toContainText('Opiskelu')
  // a page outside the branch with no link to it leaves the map; the branch stays
  await expect.poll(() => page.evaluate(() => (window as any).__mkMap.at('Mökkiremontti'))).toBeNull()
  expect(await page.evaluate(() => Array.isArray((window as any).__mkMap.at('Neuroverkot')))).toBe(true)
  await page.reload()
  await expect(page.locator('.mscope')).toContainText('Opiskelu')
  await page.locator('.mscope button').click()
  await expect(page.locator('.mscope')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => Array.isArray((window as any).__mkMap.at('Mökkiremontti')))).toBe(true)
})

test('map: a click opens the page at once, a right click gives the menu with "show only this branch"', async ({ app: page }) => {
  await show(page, 'map')
  await page.waitForTimeout(500)
  const at = (t: string) => page.evaluate((t) => (window as any).__mkMap.at(t), t)
  const [x, y] = await at('Opiskelu')
  await page.mouse.click(x, y)
  await expect(page.locator('.pane').first()).toContainText('Opiskelu')
  await expect(page.locator('.dmap .info')).toHaveCount(0)
  await expect(page.locator('.dmap canvas')).toBeVisible()
  const [x2, y2] = await at('Projektit')
  await page.mouse.click(x2, y2, { button: 'right' })
  await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Show only this branch on the map' }).click()
  await expect(page.locator('.mscope')).toContainText('Projektit')
  // the right click opened no page
  await expect(page.locator('.pane').first()).toContainText('Opiskelu')
})

test('map: "show only one branch" in the filters, then a click on the branch', async ({ app: page }) => {
  await show(page, 'map')
  await page.waitForTimeout(500)
  await page.locator('.mfbtn').click()
  await page.getByRole('button', { name: 'Show only one branch on the map' }).click()
  await expect(page.locator('.dmap .pban')).toContainText('Click the branch')
  const [x, y] = await page.evaluate(() => (window as any).__mkMap.at('Opiskelu'))
  await page.mouse.click(x, y)
  await expect(page.locator('.mscope')).toContainText('Opiskelu')
  await expect.poll(() => page.evaluate(() => (window as any).__mkMap.at('Mökkiremontti'))).toBeNull()
})

test('map: zooms out until the whole map is clearly smaller than the pane', async ({ app: page }) => {
  await show(page, 'map')
  await page.waitForTimeout(500)
  const box = (await page.locator('.dmap canvas').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400)
  await page.waitForTimeout(200)
  const pts: [number, number][] = await page.evaluate(() => {
    const m = (window as any).__mkMap
    return ['Projektit', 'Opiskelu', 'Mökkiremontti', 'Neuroverkot', 'Talous'].map((t) => m.at(t)).filter(Boolean)
  })
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(box.width * 0.5)
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(box.height * 0.5)
  // but not to nothing
  expect(Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20)
})

test('map: links both ways between two pages are one reference line, links counted from the text', async ({ app: page }) => {
  const a = await idOf('Talous')
  const b = await idOf('Neuroverkot')
  const add = async (id: string, text: string) => {
    const p = await call<{ body: string; hash: string }>('page_get', { id })
    await call('page_save', { id, body: p.body + '\n' + text + '\n', baseHash: p.hash })
  }
  await add(a, `[[${b}|Neuroverkot]] ja taas [[${b}|Neuroverkot]]`)
  await add(b, `[[${a}|Talous]]`)
  const g = await call<{ pages: Record<string, { links: string[]; linkN: number[] }> }>('graph')
  expect(g.pages[a].linkN[g.pages[a].links.indexOf(b)]).toBe(2)
  const pairs = new Set<string>()
  let directed = 0
  for (const [x, p] of Object.entries(g.pages))
    for (const y of p.links) if (g.pages[y] && x !== y) (directed++, pairs.add([x, y].sort().join('|')))
  expect(directed).toBeGreaterThan(pairs.size)
  await page.reload()
  await show(page, 'map')
  await expect.poll(() => page.evaluate(() => (window as any).__mkMap.refs())).toBe(pairs.size)
})

test('the tree edge and the line between notes and map can be dragged, and are remembered', async ({ app: page }) => {
  await show(page, 'home')
  const side = page.locator('.dside')
  const w0 = (await side.boundingBox())!.width
  const h = (await page.locator('.dtreesplit').boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + 200)
  await page.mouse.down()
  await page.mouse.move(h.x + 120, h.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await side.boundingBox())!.width).toBeGreaterThan(w0 + 100)
  const notes = page.locator('.dnotes')
  const n0 = (await notes.boundingBox())!.width
  const s = (await page.locator('.dws > .dsplit').boundingBox())!
  await page.mouse.move(s.x + s.width / 2, s.y + 300)
  await page.mouse.down()
  await page.mouse.move(s.x - 150, s.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await notes.boundingBox())!.width).toBeLessThan(n0 - 100)
  const [w1, n1] = [(await side.boundingBox())!.width, (await notes.boundingBox())!.width]
  await page.reload()
  await expect(page.locator('.dnotes')).toBeVisible()
  expect(Math.abs((await page.locator('.dside').boundingBox())!.width - w1)).toBeLessThan(3)
  expect(Math.abs((await page.locator('.dnotes').boundingBox())!.width - n1)).toBeLessThan(3)
  // double-click puts the tree back to its normal width
  await page.locator('.dtreesplit').dblclick()
  await expect.poll(async () => (await page.locator('.dside').boundingBox())!.width).toBeLessThan(w0 + 3)
})

test('a page opened beside has its own expand all and collapse all', async ({ app: page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await show(page, 'pages')
  await openPage(page, 'Projektit')
  const pane = (i: number) => page.locator('.pane').nth(i)
  await pane(0).locator('.sub', { hasText: 'Mökkiremontti' }).first().locator('.subh button').last().click()
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(pane(1)).not.toContainText('Uusi ryhmäkeskus')
  await pane(1).locator('.phead').getByRole('button', { name: 'Expand all' }).click()
  await expect(pane(1)).toContainText('Uusi ryhmäkeskus')
  // the first page stays as it was
  await expect(pane(0)).not.toContainText('Uusi ryhmäkeskus')
  await pane(1).locator('.phead').getByRole('button', { name: 'Collapse all' }).click()
  await expect(pane(1)).not.toContainText('Uusi ryhmäkeskus')
})

test('opening a page from the tree changes only the main page; pages opened beside it stay', async ({ app: page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await show(page, 'pages')
  await openPage(page, 'Projektit')
  const pane = (i: number) => page.locator('.pane').nth(i)
  await pane(0).locator('.sub', { hasText: 'Mökkiremontti' }).first().locator('.subh button').last().click()
  await expect(page.locator('.pane')).toHaveCount(2)
  await page.locator('.side, .dside').locator('[role=treeitem]', { hasText: 'Opiskelu' }).first().click()
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(pane(0).locator('.phead')).toContainText('Opiskelu')
  await expect(pane(1).locator('.phead')).toContainText('Mökkiremontti')
})

test('search: opening it keeps the text in place; a hit opens alongside', async ({ app: page }) => {
  await show(page, 'home')
  await openPage(page, 'Sähkösuunnitelma')
  const ps = page.locator('.dnotes .ps').first()
  // a long page, scrolled down
  await ps.evaluate((el) => {
    const pad = document.createElement('div')
    pad.id = 'pad'
    pad.style.height = '3000px'
    el.appendChild(pad)
    el.scrollTop = 600
  })
  const padY = async () => (await page.locator('#pad').boundingBox())!.y
  const before = await padY()
  await page.locator('.dside [data-desk-search]').click()
  const input = page.locator('.dsearch input')
  await expect(input).toBeFocused()
  await page.waitForTimeout(200)
  expect(Math.abs((await padY()) - before)).toBeLessThan(2)
  // the search row is at the top of what is shown
  const pb = (await ps.boundingBox())!
  const ib = (await input.boundingBox())!
  expect(ib.y).toBeGreaterThanOrEqual(pb.y - 1)
  expect(ib.y).toBeLessThan(pb.y + 200)
  await input.fill('budjetti')
  await page.waitForTimeout(400)
  await page.locator('.drow').first().locator('.dbeside').click()
  await expect(page.locator('.pane').first().locator('.phead')).toContainText('Sähkösuunnitelma')
  await expect(page.locator('.pane').last().locator('.phead')).toContainText('Budjetti 2027')
})
