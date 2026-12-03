// Copies Excalidraw's fonts next to the app so drawings never load fonts from a CDN.
// The CJK handwriting font (Xiaolai, 13 MB) is left out; see docs/DECISIONS.md.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const src = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
const dst = 'public/excalidraw-assets/fonts'
if (!existsSync(src)) {
  console.warn('excalidraw fonts not found, skipping')
  process.exit(0)
}
mkdirSync(dst, { recursive: true })
for (const d of readdirSync(src)) {
  if (d === 'Xiaolai') continue
  cpSync(join(src, d), join(dst, d), { recursive: true })
}
console.log('excalidraw fonts copied')
