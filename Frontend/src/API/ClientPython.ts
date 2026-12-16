// src/API/ClientPython.ts
//
// Main-thread manager for the browser Python sandbox. One module worker owns
// Pyodide; calls are serialized. If a snippet exceeds EXEC_TIMEOUT_MS the
// worker is terminated (killing the WASM execution) and a timed-out result is
// returned to the server.
import { fetchWithRefresh, authHeader } from '../Auth/FetchHelper'

const BASE_URL = import.meta.env.VITE_BASE_URL
const EXEC_TIMEOUT_MS = 30000
const MAX_CODE_CHARS = 20000
const MAX_OUTPUT_CHARS = 4000

export interface ClientPythonResult {
  stdout: string
  stderr: string
  exit_code: number
  timed_out: boolean
}

interface WorkerReply {
  id: number
  ok: boolean
  stdout: string
  stderr: string
  exit_code: number
  timed_out: boolean
  error?: string
}

interface PendingJob {
  resolve: (result: ClientPythonResult) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let worker: Worker | null = null
let nextId = 0
let queue: Promise<unknown> = Promise.resolve()
const pending = new Map<number, PendingJob>()

function resetWorker() {
  if (worker) {
    worker.terminate()
    worker = null
  }
}

function failAll(message: string) {
  for (const job of pending.values()) {
    clearTimeout(job.timer)
    job.reject(new Error(message))
  }
  pending.clear()
}

function getWorker(): Worker {
  if (worker) return worker

  worker = new Worker(new URL('../Workers/pythonSandbox.worker.ts', import.meta.url), {
    type: 'module',
  })

  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data
    const job = pending.get(reply.id)
    if (!job) return
    pending.delete(reply.id)
    clearTimeout(job.timer)

    if (!reply.ok) {
      job.reject(new Error(reply.error || 'Browser Python sandbox failed'))
      return
    }

    job.resolve({
      stdout: String(reply.stdout ?? '').slice(0, MAX_OUTPUT_CHARS),
      stderr: String(reply.stderr ?? '').slice(0, MAX_OUTPUT_CHARS),
      exit_code: Number.isInteger(reply.exit_code) ? reply.exit_code : 1,
      timed_out: Boolean(reply.timed_out),
    })
  }

  worker.onerror = (event) => {
    failAll(event.message || 'Browser Python worker crashed')
    resetWorker()
  }

  return worker
}

function executeOnce(code: string): Promise<ClientPythonResult> {
  return new Promise((resolve, reject) => {
    const id = ++nextId

    const timer = setTimeout(() => {
      pending.delete(id)
      resetWorker()
      resolve({
        stdout: '',
        stderr: `Python sandbox timed out after ${EXEC_TIMEOUT_MS / 1000}s in the browser.`,
        exit_code: 124,
        timed_out: true,
      })
    }, EXEC_TIMEOUT_MS)

    pending.set(id, { resolve, reject, timer })

    try {
      getWorker().postMessage({ id, code })
    } catch (err) {
      pending.delete(id)
      clearTimeout(timer)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

// Start downloading/compiling Pyodide before the first tool call so the
// 30s execution budget is not consumed by the WebAssembly cold start.
export function warmUpPython(): void {
  try {
    getWorker().postMessage({ warm: true })
  } catch (err) {
    console.warn('[ClientPython] Could not start the Python worker:', err)
  }
}

export function runPythonInBrowser(code: string): Promise<ClientPythonResult> {
  if (typeof code !== 'string' || !code.trim()) {
    return Promise.resolve({
      stdout: '',
      stderr: 'No Python code was provided.',
      exit_code: 2,
      timed_out: false,
    })
  }

  if (code.length > MAX_CODE_CHARS) {
    return Promise.resolve({
      stdout: '',
      stderr: `Python code is too large (${code.length} chars); the limit is ${MAX_CODE_CHARS}.`,
      exit_code: 2,
      timed_out: false,
    })
  }

  const job = queue.then(() => executeOnce(code))
  queue = job.catch(() => undefined)
  return job
}

export async function reportPythonResult(
  chatId: string,
  toolCallId: string,
  result: ClientPythonResult,
): Promise<void> {
  const res = await fetchWithRefresh(
    `${BASE_URL}/chats/${chatId}/msgs/tool-result/${encodeURIComponent(toolCallId)}`,
    {
      method: 'POST',
      headers: authHeader(),
      body: JSON.stringify({
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode: result.exit_code,
        timedOut: result.timed_out,
      }),
    },
  )

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(detail || `Failed to submit browser Python result (${res.status})`)
  }
}
