import { test, expect, openPage, body, show } from './fixture'

test.describe('editor', () => {
  test('read mode by default; double-click edits and the change is saved to the file', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await expect(ed).not.toHaveClass(/editing/)
    await ed.locator('.ProseMirror > p').first().dblclick()
    await expect(ed).toHaveClass(/editing/)
    await page.keyboard.press('End')
    await page.keyboard.type(' Lisätty lause.')
    await page.keyboard.press('Escape')
    await expect(ed).not.toHaveClass(/editing/)
    await expect.poll(() => body('Lineaarialgebra')).toContain('Lisätty lause.')
    // the rest of the file is kept as it was
    expect(await body('Lineaarialgebra')).toContain('Matriisit, ominaisarvot ja SVD #matematiikka')
  })

  test('[[ inserts a link, #tag becomes a tag, lists keep their type', async ({ app: page }) => {
    // a slow machine (as in CI) must not lose keys typed right after choosing a link
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Katso [[')
    await expect(page.locator('.modal')).toBeVisible()
    await page.keyboard.type('Neuroverk')
    await expect(page.locator('.modal [role=option]').first()).toContainText('Neuroverkot')
    await page.keyboard.press('Enter')
    await expect(page.locator('.modal')).toHaveCount(0)
    await expect(ed.locator('.ProseMirror')).toBeFocused()
    await page.keyboard.type('ja #kertaus ')
    await page.keyboard.press('Enter')
    await page.keyboard.type('1. eka')
    await page.keyboard.press('Enter')
    await page.keyboard.type('toka')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.type('ali')
    // a nested numbered list is shown with letters but written with numbers and a tab (Obsidian reads it)
    await expect(ed.locator('ol ol li', { hasText: 'ali' })).toBeVisible()
    expect(await ed.locator('ol ol').first().evaluate((el) => getComputedStyle(el).listStyleType)).toBe('lower-alpha')
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/Katso \[\[\w+\|Neuroverkot\]\] ja #kertaus/)
    const b = await body('Lineaarialgebra')
    expect(b).toContain('1. eka\n2. toka\n\t1. ali')
    await expect(ed.locator('a.wl', { hasText: 'Neuroverkot' })).toBeVisible()
  })

  test('Tab indents the text and keeps the focus in the editor', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('- yksi')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Tavallista tekstiä')
    // plain text after a list goes under its last item
    await page.keyboard.press('Home')
    await page.keyboard.press('Tab')
    await expect(ed.locator('.ProseMirror')).toBeFocused()
    await expect(ed.locator('ul ul li', { hasText: 'Tavallista tekstiä' })).toBeVisible()
    await page.keyboard.press('Shift+Tab')
    await expect(ed.locator('.ProseMirror')).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toContain('- yksi\n\t- Tavallista tekstiä')
  })

  test('Tab and Shift+Tab move all selected bullets one level', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('- eka')
    for (const w of ['toka', 'kolmas', 'neljäs']) {
      await page.keyboard.press('Enter')
      await page.keyboard.type(w)
    }
    // select from "toka" to the end of "neljäs"
    await ed.getByText('toka', { exact: true }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('Tab')
    await expect(ed.locator('.ProseMirror')).toBeFocused()
    await expect(ed.locator('ul ul > li')).toHaveCount(3)
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toContain('- eka\n\t- toka\n\t- kolmas\n\t- neljäs')
    // and back
    await ed.getByText('toka', { exact: true }).dblclick()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('Shift+Tab')
    await expect(ed.locator('ul ul > li')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toContain('- eka\n- toka\n- kolmas\n- neljäs')
  })

  test('the Link button makes the selected text a link to any page, keeping the text', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Lue tästä lisää')
    // select "tästä"
    for (let i = 0; i < ' lisää'.length; i++) await page.keyboard.press('ArrowLeft')
    for (let i = 0; i < 'tästä'.length; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.getByRole('toolbar').getByRole('button', { name: /Link/ }).click()
    // the selected text is in the search, and typing replaces it
    await expect(page.locator('.modal input')).toHaveValue('tästä')
    await page.keyboard.type('Neuroverk')
    await expect(page.locator('.modal [role=option]').first()).toContainText('Neuroverkot')
    await page.keyboard.press('Enter')
    await expect(ed.locator('a.wl', { hasText: 'tästä' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/Lue \[\[\w+\|tästä\]\] lisää/)
  })

  test('the toolbar is one row; text styles and things to insert are in its menus', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Otsikoksi')
    const bar = page.getByRole('toolbar')
    const h = await bar.evaluate((el) => el.getBoundingClientRect().height)
    expect(h).toBeLessThan(60)
    await bar.getByRole('button', { name: /Text style/ }).click()
    await page.getByRole('menu').getByRole('menuitemcheckbox', { name: 'Heading 2' }).click()
    await expect(ed.locator('h2', { hasText: 'Otsikoksi' })).toBeVisible()
    await expect(ed.locator('.ProseMirror')).toBeFocused()
    // subpages have their own buttons, the rest to insert is behind +
    await expect(bar.getByRole('button', { name: /Add an existing page as a subpage/ })).toBeVisible()
    await bar.getByRole('button', { name: /Insert/ }).click()
    await expect(page.getByRole('menu').getByRole('menuitemcheckbox', { name: 'Drawing' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toContain('## Otsikoksi')
  })

  test('right click on selected text makes it a tag, a link or a subpage', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Tagi kertaus ja linkki Neuroverkot nyt')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Oma alaosio tästä')
    // a word: double-click selects it, right click opens the menu on it
    const at = async (w: string) => {
      const b = await ed.evaluate((root, w) => {
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let n = tw.nextNode() as Text | null; n; n = tw.nextNode() as Text | null) {
          const i = n.data.indexOf(w)
          if (i < 0) continue
          const r = document.createRange()
          r.setStart(n, i)
          r.setEnd(n, i + w.length)
          const x = r.getBoundingClientRect()
          return { x: x.x + x.width / 2, y: x.y + x.height / 2 }
        }
        return null
      }, w)
      await page.mouse.dblclick(b!.x, b!.y)
      await page.mouse.click(b!.x, b!.y, { button: 'right' })
      await expect(page.locator('.ctxmenu')).toBeVisible()
    }
    await at('kertaus')
    await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Make a tag' }).click()
    await at('Neuroverkot')
    await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Make a link' }).click()
    await expect(page.locator('.modal input')).toHaveValue('Neuroverkot')
    await expect(page.locator('.modal [role=option]').first()).toContainText('Neuroverkot')
    await page.keyboard.press('Enter')
    await expect(page.locator('.modal')).toHaveCount(0)
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/Tagi #kertaus ja linkki \[\[\w+\|Neuroverkot\]\] nyt/)
    // a whole paragraph becomes a subpage
    const p = ed.locator('.ProseMirror > p', { hasText: 'Oma alaosio tästä' })
    await p.click({ clickCount: 3 })
    const box = (await p.boundingBox())!
    await page.mouse.click(box.x + 20, box.y + box.height / 2, { button: 'right' })
    await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Make a subpage' }).click()
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/!\[\[\w+\|Oma alaosio tästä\]\]/)
    // an inflected word keeps its own text as the link text
    await ed.locator('.ProseMirror > p').first().click()
    await page.keyboard.press('End')
    await page.keyboard.type(' ja monta neuroverkkoa')
    await at('neuroverkkoa')
    await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Make a link' }).click()
    await page.locator('.modal input').fill('Neuroverkot')
    await expect(page.locator('.modal [role=option]').first()).toContainText('Neuroverkot')
    await page.keyboard.press('Enter')
    await expect(ed.locator('a.wl', { hasText: 'neuroverkkoa' })).toBeVisible()
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/monta \[\[\w+\|neuroverkkoa\]\]/)
    // right click on a link: edit its text, then back to the page name
    await ed.locator('a.wl', { hasText: 'neuroverkkoa' }).click({ button: 'right' })
    await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Edit the link text' }).click()
    await page.locator('.modal input').fill('neuroverkoista')
    await page.keyboard.press('Enter')
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/monta \[\[\w+\|neuroverkoista\]\]/)
    await ed.locator('a.wl', { hasText: 'neuroverkoista' }).click({ button: 'right' })
    await page.locator('.ctxmenu').getByRole('menuitem', { name: 'Use the page name' }).click()
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/monta \[\[\w+\|Neuroverkot\]\]/)
  })

  test('one click on a link opens the page next to it; opening a subpage does not start editing', async ({ app: page }) => {
    await show(page, 'pages')
    await openPage(page, 'Neuroverkot')
    await page.locator('.pane').last().locator('a.wl', { hasText: 'Lineaarialgebra' }).first().click()
    await expect(page.locator('.pane')).toHaveCount(2)
    await expect(page.locator('.pane').last().locator('.phead')).toContainText('Lineaarialgebra')
    // the page that opened does not start editing (desktop text is always editable, but not focused)
    await expect(page.locator('.pane').last().locator('.ed.editing')).toHaveCount(0)
  })
})

test.describe('clipboard', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

  test('Ctrl+V reads Markdown, Ctrl+Shift+V pastes plain text, a clipboard image becomes an attachment', async ({ app: page }) => {
    await openPage(page, 'Lineaarialgebra')
    const ed = page.locator('.pane').last().locator('.ed').first()
    await ed.locator('.ProseMirror > p').first().dblclick()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.evaluate(() => navigator.clipboard.writeText('**lihava** ja *kursiivi*'))
    await page.keyboard.press('Control+v')
    await expect(ed.locator('strong', { hasText: 'lihava' })).toBeVisible()
    await page.keyboard.press('Enter')
    await page.evaluate(() => navigator.clipboard.writeText('**ei lihava**'))
    await page.keyboard.press('Control+Shift+v')
    await expect(ed.locator('p', { hasText: '**ei lihava**' })).toBeVisible()
    // an image on the clipboard is saved as an attachment next to the page
    await page.keyboard.press('Enter')
    await page.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = c.height = 8
      c.getContext('2d')!.fillRect(0, 0, 8, 8)
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'))
      const dt = new DataTransfer()
      dt.items.add(new File([blob], 'leike.png', { type: 'image/png' }))
      document.querySelector('.ed.editing .ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    await page.keyboard.press('Escape')
    await expect.poll(() => body('Lineaarialgebra')).toMatch(/!\[\[_liitteet\/[^\]]+\.png\]\]/)
    const b = await body('Lineaarialgebra')
    expect(b).toContain('**lihava** ja *kursiivi*')
    expect(b).toContain('\\*\\*ei lihava\\*\\*')
    await expect(ed.locator('img')).toBeVisible()
  })
})

test('files that are opened but not edited stay byte-identical, also with unknown Markdown', async ({ app: page }) => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { call } = await import('./fixture')
  const vault: string = (await call('app_info')).vault
  // an invented page with Markdown the editor does not model
  const odd = [
    '---',
    'id: q0dd7m4rkd',
    'title: Outo muotoilu',
    '---',
    'Otsikko alleviivattuna',
    '======================',
    '',
    'Alaviite[^1] ja <kbd>Ctrl</kbd>   kolme välilyöntiä.  ',
    '',
    '[^1]: Alaviitteen teksti.',
    '',
    '* tähti',
    '+ plus',
    '',
    '<details><summary>Lisää</summary>piilossa</details>',
    '',
    '    sisennetty koodi',
    '',
    'Viimeinen rivi ilman rivinvaihtoa',
  ].join('\r\n')
  fs.writeFileSync(path.join(vault, 'Outo muotoilu.md'), odd)
  await expect.poll(async () => Object.values((await call('graph')).pages).some((p: any) => p.title === 'Outo muotoilu')).toBe(true)
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('.') ? [] : e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  const before = new Map(files(vault).map((f) => [f, fs.readFileSync(f)]))
  const g = await call('graph')
  for (const p of Object.values(g.pages) as any[]) {
    await openPage(page, p.title)
    await page.waitForTimeout(150)
  }
  await show(page, 'map')
  await page.waitForTimeout(800)
  const after = files(vault)
  expect(after.sort()).toEqual([...before.keys()].sort())
  for (const f of after) expect(fs.readFileSync(f).equals(before.get(f)!), f).toBe(true)
  expect(fs.readFileSync(path.join(vault, 'Outo muotoilu.md'), 'utf8')).toBe(odd)
})
