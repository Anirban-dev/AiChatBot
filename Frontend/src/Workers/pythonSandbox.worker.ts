/// <reference lib="webworker" />

// Dedicated Web Worker: the only place Python/WebAssembly runs.
// A fresh globals dict is used per snippet, stdout/stderr are captured, and the
// main thread can terminate this worker to enforce the wall-clock timeout.

interface ExecuteRequest {
  id: number
  code: string
}

interface Runtime {
  runPythonAsync: (code: string, options?: { globals?: unknown }) => Promise<unknown>
  toPy: (value: Record<string, unknown>) => { destroy?: () => void }
  setStdout: (options: { batched: (text: string) => void }) => void
  setStderr: (options: { batched: (text: string) => void }) => void
}

declare const self: DedicatedWorkerGlobalScope

const OUTPUT_CAP = 4000
let runtimePromise: Promise<Runtime> | null = null
let stdout = ''
let stderr = ''

function appendOutput(kind: 'out' | 'err', text: string) {
  const current = kind === 'out' ? stdout : stderr
  const remaining = OUTPUT_CAP - current.length
  if (remaining <= 0) return
  const clipped = text.length > remaining ? text.slice(0, remaining) : text
  if (kind === 'out') stdout += clipped
  else stderr += clipped
}

function pyodideBase(): string {
  return new URL('/pyodide/', self.location.origin).href
}

async function getRuntime(): Promise<Runtime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const moduleUrl = `${pyodideBase()}pyodide.mjs`
      const mod = await import(/* @vite-ignore */ moduleUrl) as {
        loadPyodide: (options: { indexURL: string }) => Promise<Runtime>
      }
      const runtime = await mod.loadPyodide({ indexURL: pyodideBase() })
      runtime.setStdout({ batched: (text: string) => appendOutput('out', text) })
      runtime.setStderr({ batched: (text: string) => appendOutput('err', text) })
      return runtime
    })().catch((err) => {
      runtimePromise = null
      throw err
    })
  }
  return runtimePromise
}

self.onmessage = async (event: MessageEvent<ExecuteRequest | { warm: true }>) => {
  if ((event.data as { warm?: boolean }).warm) {
    try {
      await getRuntime()
      self.postMessage({ id: -1, ok: true, warm: true })
    } catch (err) {
      self.postMessage({
        id: -1,
        ok: false,
        warm: true,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return
  }

  const { id, code } = event.data as ExecuteRequest
  stdout = ''
  stderr = ''
  let exitCode = 0

  try {
    const runtime = await getRuntime()
    const globals = runtime.toPy({ __name__: '__main__' })
    try {
      const result = await runtime.runPythonAsync(code, { globals })
      if (result && typeof (result as { destroy?: unknown }).destroy === 'function') {
        ;(result as { destroy: () => void }).destroy()
      }
    } finally {
      globals.destroy?.()
    }
  } catch (err) {
    exitCode = 1
    const message = err instanceof Error ? (err.stack || err.message) : String(err)
    appendOutput('err', message)
  }

  self.postMessage({
    id,
    ok: true,
    stdout,
    stderr,
    exit_code: exitCode,
    timed_out: false,
  })
}

export {}
