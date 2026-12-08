// Builds the single-file browser demo: dist-demo/mind-bank-demo.html.
//
// 1. The core (crates/demo-wasm) is compiled for wasm32-wasip1. SQLite is C,
//    so this needs clang with a WebAssembly backend and a WASI libc:
//      rustup target add wasm32-wasip1
//      apt-get install clang llvm wasi-libc libclang-rt-dev-wasm32   (Debian/Ubuntu)
//    or point WASI_SYSROOT at a wasi-sdk sysroot.
// 2. The module is gzip-compressed (the page unpacks it with DecompressionStream).
// 3. Vite builds the UI with vite.demo.config.ts and inlines everything.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'

const sysroot = process.env.WASI_SYSROOT
const include = sysroot ? join(sysroot, 'include', 'wasm32-wasip1') : '/usr/include/wasm32-wasi'
const libdir = sysroot ? join(sysroot, 'lib', 'wasm32-wasip1') : '/usr/lib/wasm32-wasi'

// Link only libc's emulation libraries; Rust brings its own libc.
const emu = resolve('target/demo/wasi-emu')
mkdirSync(emu, { recursive: true })
for (const f of readdirSync(libdir)) if (f.startsWith('libwasi-emulated-')) copyFileSync(join(libdir, f), join(emu, f))

const llvmAr = ['llvm-ar', 'llvm-ar-19', 'llvm-ar-18', 'llvm-ar-17'].find((b) => {
  try {
    execFileSync(b, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})
const defs = ['-USQLITE_THREADSAFE', '-DSQLITE_THREADSAFE=0', '-DLONGDOUBLE_TYPE=double']
for (const e of ['MMAN', 'GETPID', 'SIGNAL', 'PROCESS_CLOCKS']) defs.push(`-D_WASI_EMULATED_${e}`)
const env = {
  ...process.env,
  CC_wasm32_wasip1: process.env.CC_wasm32_wasip1 ?? 'clang',
  AR_wasm32_wasip1: process.env.AR_wasm32_wasip1 ?? llvmAr ?? 'llvm-ar',
  CFLAGS_wasm32_wasip1: ['--target=wasm32-wasi', '-isystem', include, ...defs].join(' '),
  CARGO_TARGET_WASM32_WASIP1_RUSTFLAGS: ['-L', emu, ...['mman', 'getpid', 'signal', 'process-clocks'].flatMap((l) => ['-l', `static=wasi-emulated-${l}`])].join(
    ' ',
  ),
}
execFileSync('cargo', ['build', '-p', 'muistikartta-demo-wasm', '--target', 'wasm32-wasip1', '--profile', 'demo'], { stdio: 'inherit', env })

const wasm = readFileSync('target/wasm32-wasip1/demo/muistikartta_demo_wasm.wasm')
const gz = gzipSync(wasm, { level: 9 })
writeFileSync('target/demo/core.wasm.gz', gz)
console.log(`core: ${(wasm.length / 1e6).toFixed(1)} MB, gzip ${(gz.length / 1e6).toFixed(1)} MB`)

execFileSync('npx', ['vite', 'build', '--config', 'vite.demo.config.ts'], { stdio: 'inherit' })
if (!existsSync('dist-demo/index.html')) throw new Error('vite produced no dist-demo/index.html')
// the tab icon as a data URL, so nothing is left beside the file
const icon = readdirSync('dist-demo').find((f) => f.endsWith('.png'))
let html = readFileSync('dist-demo/index.html', 'utf8')
if (icon) {
  const data = readFileSync(join('dist-demo', icon)).toString('base64')
  html = html.replace(new RegExp(`href="[^"]*${icon}"`), `href="data:image/png;base64,${data}"`)
  rmSync(join('dist-demo', icon))
}
writeFileSync('dist-demo/mind-bank-demo.html', html)
rmSync('dist-demo/index.html')
console.log(`dist-demo/mind-bank-demo.html: ${(statSync('dist-demo/mind-bank-demo.html').size / 1e6).toFixed(1)} MB`)
