// Copies the Pyodide WebAssembly runtime shipped by npm into public/pyodide
// so nginx serves it from our own origin (no CDN dependency).
import { cp, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)

let source
try {
  source = dirname(require.resolve('pyodide/package.json'))
} catch {
  console.warn('[pyodide] package not installed yet; skipping asset copy')
  process.exit(0)
}

const target = join(process.cwd(), 'public', 'pyodide')
const files = [
  'pyodide.mjs',
  'pyodide.asm.mjs',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
]

await rm(target, { recursive: true, force: true })
await mkdir(target, { recursive: true })

for (const file of files) {
  await cp(join(source, file), join(target, file))
}

console.log(`[pyodide] copied ${files.length} runtime files to ${target}`)
