// Dev-only visual check for chat UI changes. Runs inside the workspace
// container: starts Vite on 127.0.0.1:5199 (not public), screenshots the
// light + dark preview page, and checks computed styles for theme contrast.
//
// Usage (from Frontend/):  node dev/screenshot.mjs
// Output: dev/screenshots/*.png  (gitignored, not part of the prod build)

import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { chromium } from 'playwright'

const here = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(here, '..')
const outDir = path.join(here, 'screenshots')
const PORT = Number(process.env.UI_PREVIEW_PORT || 5199)
const URL = `http://127.0.0.1:${PORT}/dev/ui-preview.html`

mkdirSync(outDir, { recursive: true })

const vite = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: frontendDir, stdio: 'ignore', detached: process.platform !== 'win32' },
)

const stopVite = () => {
  if (vite.killed) return
  try {
    // Kill the whole process group so no orphaned vite child stays on the port.
    if (process.platform !== 'win32' && vite.pid) process.kill(-vite.pid, 'SIGTERM')
    else vite.kill()
  } catch { /* already gone */ }
}
process.on('exit', stopVite)

async function waitForServer(timeoutMs = 30000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(URL)
      if (res.ok) return
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Vite preview did not start at ${URL}`)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  await waitForServer()

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

  await page.goto(URL, { waitUntil: 'networkidle' })
  await wait(800)

  // Theme proof from computed styles.
  const styles = await page.evaluate(() => {
    const pick = (dark) => {
      const root = document.querySelector(dark ? '.dark.col' : '.col:not(.dark)')
      const cs = (sel) => {
        const el = root.querySelector(sel)
        if (!el) return null
        const s = getComputedStyle(el)
        return { color: s.color, background: s.backgroundColor }
      }
      const blocks = [...root.querySelectorAll('.thinking-block')]
      return {
        block: cs('.thinking-block'),
        tool: cs('.thinking-tool'),
        stepText: cs('.thinking-step-text'),
        liveExpanded: blocks[0]?.querySelector('.thinking-block-head')?.getAttribute('aria-expanded'),
        finishedExpanded: blocks[1]?.querySelector('.thinking-block-head')?.getAttribute('aria-expanded'),
        blockWidths: blocks.map((b) => Math.round(b.getBoundingClientRect().width)),
        answerWidths: [...root.querySelectorAll('.rounded-2xl.rounded-bl-sm')].map((b) => Math.round(b.getBoundingClientRect().width)),
      }
    }
    return { light: pick(false), dark: pick(true) }
  })
  console.log(JSON.stringify(styles, null, 1))

  await page.screenshot({ path: path.join(outDir, '01-default.png'), fullPage: true })

  // Open the finished block + all its expandable tool rows in both themes.
  for (const col of ['.col:not(.dark)', '.dark.col']) {
    const root = page.locator(col)
    await root.locator('.thinking-block-head').nth(1).click()
    if (col === '.col:not(.dark)') {
      // Mid-unfold frame: the body must reveal top -> bottom (downwards).
      await wait(100)
      const unfolding = await root.locator('.thinking-block').nth(1).evaluate((b) => ({
        headBottom: Math.round(b.querySelector('.thinking-block-head').getBoundingClientRect().bottom),
        bodyBox: (() => {
          const r = b.querySelector('.thinking-block-body').getBoundingClientRect()
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) }
        })(),
        clip: (() => {
          const el = b.querySelector('.thinking-collapse')
          const r = el.getBoundingClientRect()
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) }
        })(),
      }))
      console.log('mid-unfold:', JSON.stringify(unfolding))
      await page.screenshot({ path: path.join(outDir, '03-opening-mid.png'), fullPage: true })
      await wait(400)
    }
    const tools = root.locator('.thinking-block').nth(1).locator('button.thinking-tool-row')
    const count = await tools.count()
    for (let i = 0; i < count; i++) await tools.nth(i).click()
  }
  await wait(500)
  await page.screenshot({ path: path.join(outDir, '02-expanded.png'), fullPage: true })

  // Scroll-anchoring check: with the chat scroller's overflow-anchor disabled,
  // opening a tool row must leave the row fixed in the viewport and grow down.
  const anchorCheck = async (mode) => {
    return page.evaluate(async (mode) => {
      const stream = document.getElementById('preview-scroll')
      const block = stream.querySelector('.thinking-block')
      const head = block.querySelector('.thinking-block-head')
      const wait = (ms) => new Promise((r) => setTimeout(r, ms))
      stream.style.overflowAnchor = mode
      // Ensure collapsed, then reopen the block.
      if (head.getAttribute('aria-expanded') === 'true') {
        head.click()
        await wait(400)
      }
      head.click()
      await wait(400)
      const pythonRow = [...block.querySelectorAll('button.thinking-tool-row')].find((b) =>
        b.textContent.includes('Python'),
      )
      // Put the Python row near the top of the scroller so it has room below.
      const topInStream = pythonRow.getBoundingClientRect().top - stream.getBoundingClientRect().top
      stream.scrollTop += topInStream - 40
      await wait(100)
      const before = {
        scrollTop: Math.round(stream.scrollTop),
        rowTop: Math.round(pythonRow.getBoundingClientRect().top - stream.getBoundingClientRect().top),
      }
      pythonRow.click()
      await wait(450)
      const detail = pythonRow.parentElement.querySelector('.thinking-tool-detail')
      const after = {
        scrollTop: Math.round(stream.scrollTop),
        rowTop: Math.round(pythonRow.getBoundingClientRect().top - stream.getBoundingClientRect().top),
        detailHeight: detail ? Math.round(detail.getBoundingClientRect().height) : 0,
        detailTop: detail
          ? Math.round(detail.getBoundingClientRect().top - stream.getBoundingClientRect().top)
          : null,
        rowBottom: Math.round(pythonRow.getBoundingClientRect().bottom - stream.getBoundingClientRect().top),
      }
      return { mode, before, after }
    }, mode)
  }
  console.log('anchor(auto):', JSON.stringify(await anchorCheck('auto')))
  console.log('anchor(none):', JSON.stringify(await anchorCheck('none')))

  console.log('errors:', JSON.stringify(errors))
  await browser.close()
  if (errors.length) process.exitCode = 1
} finally {
  stopVite()
}
