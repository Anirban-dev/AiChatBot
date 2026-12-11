// src/routes/admin/tools.ts
/**
 * Admin tool catalog + tool runtime settings.
 *
 * Native agent tools live in the Python service (`AiCalls/tools`). This route
 * proxies the live catalog and settings so the admin UI reflects the running agent.
 */
import { Router, Response } from 'express'
import { adminAuthMiddleware, AdminRequest } from '../../middleware/auth'
import { midLimiter } from '../../utils/ratelimitHelper'

const router = Router()
router.use(adminAuthMiddleware)

const AI_API = process.env.AI_API || 'http://localhost:8000/agent'

// ── GET /api/admin/tools ──────────────────────────────────────────────────────
router.get('/', midLimiter, async (_req: AdminRequest, res: Response) => {
  try {
    const response = await fetch(`${AI_API}/tools`, {
      signal: AbortSignal.timeout(5000),
    })
    if (response.status === 404) {
      return res.status(503).json({
        error:
          'The AI service is running a build without the tool catalog endpoint. ' +
          'Restart or rebuild the AiCalls service, then retry.',
        code: 'AI_TOOLS_ENDPOINT_MISSING',
      })
    }
    if (!response.ok) {
      return res.status(502).json({
        error: `AI engine replied with status ${response.status}`,
      })
    }
    const data = await response.json()
    return res.json(data)
  } catch (err: any) {
    return res.status(503).json({
      error: err?.message || 'AI engine unreachable — cannot load tool catalog.',
    })
  }
})

// ── GET /api/admin/tools/settings ─────────────────────────────────────────────
router.get('/settings', midLimiter, async (_req: AdminRequest, res: Response) => {
  try {
    const response = await fetch(`${AI_API}/tool-settings`, {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      return res.status(502).json({ error: `AI engine replied with status ${response.status}` })
    }
    return res.json(await response.json())
  } catch (err: any) {
    return res.status(503).json({ error: err?.message || 'AI engine unreachable — cannot load tool settings.' })
  }
})

// ── PUT /api/admin/tools/settings ─────────────────────────────────────────────
router.put('/settings', midLimiter, async (req: AdminRequest, res: Response) => {
  try {
    const response = await fetch(`${AI_API}/tool-settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req.body || {}),
      signal: AbortSignal.timeout(5000),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      return res.status(502).json({ error: data?.error || `AI engine replied with status ${response.status}` })
    }
    return res.json(data)
  } catch (err: any) {
    return res.status(503).json({ error: err?.message || 'AI engine unreachable — cannot save tool settings.' })
  }
})

export default router
