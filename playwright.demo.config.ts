import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'

// The e2e tests against the single-file demo (build it first: npm run build:demo).
// Tests that read the vault's files from disk do not apply to the demo. The demo
// starts a little slower than the devserver build (it unpacks the core), so a test
// that presses a key at once after page.reload() can miss it.
process.env.MB_DEMO ??= resolve('dist-demo/mind-bank-demo.html')

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  grepInvert: /byte-identical|change log records/,
  use: {
    locale: 'en-GB',
    viewport: { width: 1300, height: 860 },
    screenshot: 'only-on-failure',
  },
})
