// Builds the single-file browser demo (dist-demo/mind-bank-demo.html):
// the whole UI, its fonts and the core (as gzip-compressed WebAssembly) in
// one HTML file that opens straight from disk. See scripts/build-demo.mjs.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { fileURLToPath } from 'node:url'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: here('./demo'),
  publicDir: false,
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  resolve: {
    alias: {
      // Excalidraw's "Mermaid to Excalidraw" dialog pulls in ~6 MB of diagram
      // code; the demo leaves it out to stay small enough for e-mail.
      '@excalidraw/mermaid-to-excalidraw': here('./src/demo/no-mermaid.ts'),
    },
  },
  build: {
    target: 'es2022',
    outDir: here('./dist-demo'),
    emptyOutDir: true,
    assetsInlineLimit: () => true,
    chunkSizeWarningLimit: 100000,
    sourcemap: false,
  },
})
