import { test as base, expect, type Page } from '@playwright/test'

const API = 'http://127.0.0.1:1421/api/'

// MB_DEMO=<path of dist-demo/mind-bank-demo.html> runs the same tests against
// the single-file demo (playwright.demo.config.ts): the core then lives in
// the page, so commands go through it.
const DEMO = process.env.MB_DEMO
let demoPage: Page | null = null

export async function call<T = any>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (DEMO) {
    const j = await demoPage!.evaluate(([c, a]) => (window as any).__MB_DEMO__.call(c, a), [cmd, args] as const)
    if (j.err) throw new Error(j.err)
    return j.ok as T
  }
  const r = await fetch(API + cmd, { method: 'POST', body: JSON.stringify(args), headers: { 'content-type': 'application/json' } })
  const j = await r.json()
  if (j.err) throw new Error(j.err)
  return j.ok as T
}

/** Page id by title from the graph. */
export async function idOf(title: string): Promise<string> {
  const g = await call<{ pages: Record<string, { title: string }> }>('graph')
  const e = Object.entries(g.pages).find(([, p]) => p.title === title)
  if (!e) throw new Error('no page ' + title)
  return e[0]
}

export async function body(title: string): Promise<string> {
  return (await call<{ body: string }>('page_get', { id: await idOf(title) })).body
}

let n = 0

/** Every test gets a fresh invented example vault. */
export const test = base.extend<{ app: Page }>({
  app: async ({ page }, use) => {
    if (DEMO) {
      // a new browser context per test, so the demo starts from the example
      demoPage = page
      await page.addInitScript(() => ((window as any).__mkE2E = true))
      await page.goto('file://' + DEMO)
      await expect(page.locator('.dside, [data-tab=pages]').first()).toBeVisible()
      await call('settings_set', { patch: { theme: 'light', lang: 'en', recent: [], mapMode: null } })
      await page.reload()
      await expect(page.locator('.dside, [data-tab=pages]').first()).toBeVisible()
      await use(page)
      return
    }
    const dir = `tmp/e2e/vault-${process.pid}-${Date.now()}-${n++}`
    await call('vault_create_example', { path: dir })
    await call('settings_set', { patch: { theme: 'light', lang: 'en', recent: [], mapMode: null } })
    await page.addInitScript(() => ((window as any).__mkE2E = true))
    await page.goto('/')
    // desktop layout (sidebar) or the phone layout (tabs)
    await expect(page.locator('.dside, [data-tab=pages]').first()).toBeVisible()
    await use(page)
  },
})

export async function openPage(page: Page, title: string) {
  await page.keyboard.press('Control+p')
  const input = page.locator('.modal input')
  await expect(input).toBeFocused()
  await input.fill(title)
  await expect(page.locator('.modal [role=option]').first()).toContainText(title)
  await page.keyboard.press('Enter')
  await expect(page.locator('.pane').last().locator('.phead')).toContainText(title)
}

export { expect }

/**
 * Desktop: shows a part of the app with the sidebar. 'pages' = the notes
 * alone, 'map' = the map alone, 'home' = both side by side, 'search' = the
 * search box, 'settings' = settings.
 */
export async function show(page: Page, v: 'pages' | 'map' | 'home' | 'search' | 'settings') {
  const side = page.locator('.dside')
  const set = side.locator('.dfoot .dnb')
  const setOn = async () => /\bon\b/.test((await set.getAttribute('class')) ?? '')
  if (v === 'settings') {
    if (!(await setOn())) await set.click()
    await expect(page.locator('.settings')).toBeVisible()
    return
  }
  if (await setOn()) await set.click()
  if (v === 'search') {
    await side.locator('[data-desk-search]').click()
    await expect(page.locator('.dsearch input')).toBeVisible()
    return
  }
  const map = side.locator('.dni .dnb').nth(0)
  const notes = side.locator('.dni .dnb').nth(1)
  const want = { pages: [false, true], map: [true, false], home: [true, true] }[v]
  // switch the wanted one on first, so closing the other never leaves nothing
  for (const [b, on] of [
    [map, want[0]],
    [notes, want[1]],
  ] as const)
    if (on && (await b.getAttribute('aria-pressed')) !== 'true') await b.click()
  for (const [b, on] of [
    [map, want[0]],
    [notes, want[1]],
  ] as const)
    if (!on && (await b.getAttribute('aria-pressed')) === 'true') await b.click()
  if (want[0]) await expect(page.locator('.dmap canvas')).toBeVisible()
  if (want[1]) await expect(page.locator('.dnotes')).toBeVisible()
}

/** Desktop map checkboxes (Hierarchy, Network, Own layout); opens the folded list. */
export async function mapChecks(page: Page, want: { hier: boolean; net: boolean; own: boolean }) {
  const exp = page.locator('.dside button.dexp')
  if ((await exp.getAttribute('aria-expanded')) !== 'true') await exp.click()
  const boxes = page.locator('.dside .dchk input')
  const vals = [want.hier, want.net, want.own]
  for (let i = 0; i < 3; i++) if ((await boxes.nth(i).isChecked()) !== vals[i]) await boxes.nth(i).click()
}
