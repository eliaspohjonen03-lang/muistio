import AxeBuilder from '@axe-core/playwright'
import { test, expect, openPage, call, show } from './fixture'

// WCAG 2.1 A/AA rules (contrast, names, roles) on every main view, in both themes.
const views = ['home', 'pages', 'map', 'search', 'settings'] as const

for (const theme of ['light', 'dark'] as const) {
  test(`no WCAG A/AA violations in the main views (${theme})`, async ({ app: page }) => {
    await call('settings_set', { patch: { theme } })
    await page.reload()
    await openPage(page, 'Mökkiremontti')
    const problems: string[] = []
    for (const v of views) {
      await show(page, v)
      await page.waitForTimeout(400)
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      for (const x of r.violations) problems.push(`${v}: ${x.id} – ${x.help} (${x.nodes.length}) ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
    }
    expect(problems, problems.join('\n')).toEqual([])
  })
}

test('everything on the pages view is reachable with the keyboard and focus is visible', async ({ app: page }) => {
  await openPage(page, 'Mökkiremontti')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  const seen = new Set<string>()
  const want = ['Home', 'Map', 'Notes', 'Search', 'Connections', 'Subpage']
  for (let i = 0; i < 200 && !want.every((w) => [...seen].some((s) => s.includes(w))); i++) {
    await page.keyboard.press('Tab')
    const f = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      const cs = getComputedStyle(el)
      const visible = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? true : cs.boxShadow !== 'none'
      return { name: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30) || el.tagName, visible }
    })
    if (!f) continue
    expect(f.visible, `focus ring on ${f.name}`).toBe(true)
    seen.add(f.name)
    // in the text Tab indents; Esc leaves the text and Tab moves on after it
    if (await page.evaluate(() => !!document.activeElement?.closest('.ProseMirror'))) await page.keyboard.press('Escape')
  }
  for (const name of want) expect([...seen].some((s) => s.includes(name)), name).toBe(true)
})

test('touch targets on the phone layout are at least 44 px', async ({ app: page }) => {
  await openPage(page, 'Mökkiremontti')
  await page.setViewportSize({ width: 390, height: 800 })
  await page.waitForTimeout(300)
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, a[href], [role=tab], input, select')]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return false
        if (el.closest('.ProseMirror')) return false // links inside text are words, not buttons
        return Math.max(r.width, r.height) < 44 || Math.min(r.width, r.height) < 24
      })
      .map((el) => `${el.tagName}.${el.className} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 20)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`),
  )
  expect(small, small.join('\n')).toEqual([])
})

test('animations are off when the system asks for reduced motion', async ({ app: page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await expect(page.locator('.dside .dnb').first()).toBeVisible()
  const d = await page.evaluate(() => getComputedStyle(document.querySelector('.dside .dnb')!).transitionDuration)
  expect(d.split(',').every((x) => parseFloat(x) <= 0.01)).toBe(true)
})
