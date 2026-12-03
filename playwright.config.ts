import { defineConfig } from '@playwright/test'

// End-to-end tests run against the built app (dist) served by the devserver,
// which exposes the same Rust core over HTTP. Build first: npm run build.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:1421',
    locale: 'en-GB',
    viewport: { width: 1300, height: 860 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'cargo run -q -p muistikartta-devserver -- --data tmp/e2e/data --static dist --port 1421',
    url: 'http://127.0.0.1:1421/',
    reuseExistingServer: false,
    timeout: 180_000,
  },
})
