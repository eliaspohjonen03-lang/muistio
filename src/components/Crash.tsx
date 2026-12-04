// Catches a render error in one part of the app so the rest stays usable:
// shows the message and a button to try again instead of a blank window.
import { Component, type ReactNode } from 'react'
import { t } from '../state/actions'

export class Crash extends Component<{ children: ReactNode; area?: string }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) {
    return { err }
  }
  componentDidCatch(err: Error) {
    console.error(err)
  }
  render() {
    const e = this.state.err
    if (!e) return this.props.children
    return (
      <div className="crash" role="alert">
        <b>{t('crash.title', { area: this.props.area ?? '' })}</b>
        <code>{e.message}</code>
        <button className="btn" onClick={() => this.setState({ err: null })}>
          {t('crash.retry')}
        </button>
      </div>
    )
  }
}
