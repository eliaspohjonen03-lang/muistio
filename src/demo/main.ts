// Entry of the single-file demo: starts the core in the page, then the app.
import { startCore } from './core'
import { start } from '../start'

try {
  ;(window as any).__MB_DEMO__ = await startCore()
  start()
} catch (e) {
  const el = document.getElementById('boot')
  if (el) el.textContent = 'Demon käynnistys epäonnistui / The demo failed to start: ' + String(e)
  throw e
}
