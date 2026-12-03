import { test as base, expect, type Page } from '@playwright/test'

const API = 'http://127.0.0.1:1421/api/'

export async function call<T = any>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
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
    const dir = `tmp/e2e/vault-${process.pid}-${Date.now()}-${n++}`
    await call('vault_create_example', { path: dir })
    await call('settings_set', { patch: { theme: 'light', lang: 'en', recent: [], mapMode: null } })
    await page.addInitScript(() => ((window as any).__mkE2E = true))
    await page.goto('/')
    await expect(page.locator('[data-tab=pages]')).toBeVisible()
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
