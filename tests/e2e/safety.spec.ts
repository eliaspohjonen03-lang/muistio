import { test, expect, openPage, idOf, body, call } from './fixture'

test('delete with subpages, undo from the notice, and restore from the trash', async ({ app: page }) => {
  await openPage(page, 'Koneoppiminen')
  await page.locator('.pane').last().getByRole('button', { name: /^Connections/ }).click()
  await page.locator('.sheet').getByRole('button', { name: 'Delete' }).click()
  await page.locator('.modal').getByRole('button', { name: 'Delete with subpages' }).click()
  await expect(page.locator('.side .sr', { hasText: 'Koneoppiminen' })).toHaveCount(0)
  await expect(page.locator('.side .sr', { hasText: 'Neuroverkot' })).toHaveCount(0)
  expect(await body('Opiskelu')).not.toContain('|Koneoppiminen]]')
  await page.locator('.toasts').getByRole('button', { name: 'Undo' }).click()
  // back in its old place, with its subpages
  await expect.poll(() => body('Opiskelu')).toContain('|Koneoppiminen]]')
  expect(await body('Koneoppiminen')).toContain('|Neuroverkot]]')

  // again, this time restore from the trash in Settings
  await openPage(page, 'Lineaarialgebra')
  await page.locator('.pane').last().getByRole('button', { name: /^Connections/ }).click()
  await page.locator('.sheet').getByRole('button', { name: 'Delete' }).last().click()
  await page.locator('.modal').getByRole('button', { name: 'Delete' }).click()
  await expect(page.locator('.side .sr', { hasText: 'Lineaarialgebra' })).toHaveCount(0)
  await page.locator('[data-tab=settings]').click()
  await page.locator('.settings').getByRole('button', { name: 'Restore' }).first().click()
  await expect.poll(() => body('Koneoppiminen')).toContain('|Lineaarialgebra]]')
  expect(await body('Lineaarialgebra')).toContain('#matematiikka')
})

test('version history shows the differences and restores', async ({ app: page }) => {
  const id = await idOf('Aikataulu')
  const orig = await call('page_get', { id })
  await call('page_save', { id, body: orig.body + '\nUusi rivi.\n', baseHash: orig.hash })
  await openPage(page, 'Aikataulu')
  await page.locator('.pane').last().getByRole('button', { name: /^Connections/ }).click()
  await page.locator('.sheet').getByRole('button', { name: 'Version history' }).click()
  await expect(page.locator('.hist .diff-del')).toContainText('Uusi rivi.')
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await expect.poll(async () => (await call('page_get', { id })).body).toBe(orig.body)
  await expect(page.locator('.pane').last().locator('.ed')).not.toContainText('Uusi rivi.')
})

test('the change log records every save', async ({ app: page }) => {
  await openPage(page, 'Lineaarialgebra')
  const ed = page.locator('.pane').last().locator('.ed').first()
  await ed.locator('.ProseMirror > p').first().dblclick()
  await page.keyboard.press('End')
  await page.keyboard.type(' x')
  await page.keyboard.press('Escape')
  await expect.poll(() => body('Lineaarialgebra')).toContain('#matematiikka. x')
  const info = await call('app_info')
  const vault: string = info.vault
  const fs = await import('node:fs')
  const dir = `${vault}/.muistikartta/changes`
  const lines = fs.readdirSync(dir).flatMap((f) => fs.readFileSync(`${dir}/${f}`, 'utf8').trim().split('\n'))
  const id = await idOf('Lineaarialgebra')
  expect(lines.some((l) => l.includes(`"id":"${id}"`) && l.includes('"op":"update"'))).toBe(true)
})
