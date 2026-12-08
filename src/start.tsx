import React from 'react'
import { createRoot } from 'react-dom/client'
// Bundled fonts – the app never loads anything from the network.
import '@fontsource/kalam/400.css'
import '@fontsource/kalam/700.css'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import './styles/app.css'
import { App } from './App'
import { Crash } from './components/Crash'
import { boot } from './state/actions'

/** Renders the app and opens the last vault. */
export function start() {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Crash>
        <App />
      </Crash>
    </React.StrictMode>,
  )
  boot()
}
