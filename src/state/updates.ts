// Update check (Tauri updater, GitHub Releases latest.json). The only
// network access of the app in v1.
import { getState, setState, toast } from './store'
import { api } from '../api'
import { t } from './actions'

const DAY = 24 * 3600 * 1000
let pending: any = null

export async function check(manual = false): Promise<'none' | 'available' | 'error'> {
  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const u = await check()
    await api.setSettings({ lastUpdateCheck: Date.now() })
    if (!u) {
      if (manual) toast(t('settings.upToDate'))
      return 'none'
    }
    pending = u
    setState({ update: { version: u.version, notes: u.body ?? '' } })
    return 'available'
  } catch (e) {
    if (manual) toast(t('common.error', { msg: String(e) }))
    return 'error'
  }
}

export async function install() {
  if (!pending) return
  setState({ installing: true })
  try {
    await pending.downloadAndInstall()
    const { relaunch } = await import('@tauri-apps/plugin-process')
    await relaunch()
  } catch (e) {
    setState({ installing: false })
    toast(t('common.error', { msg: String(e) }))
  }
}

export function autoCheck() {
  const run = () => {
    const last = getState().settings?.lastUpdateCheck ?? 0
    if (Date.now() - last > DAY - 60_000 || last === 0) check(false)
  }
  check(false)
  setInterval(run, 3600 * 1000)
}
