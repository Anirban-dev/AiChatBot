// src/middleware/requestLogger.ts
import { Response, NextFunction } from 'express'
import { AuthRequest } from './auth'
import { writeLog } from '../utils/logger'

/**
 * Records only server-side failures (5xx).
 *
 * Successful mutations and 4xx responses are already covered by the explicit
 * `writeLog` calls in the auth/admin/chat/file routes, and request rate/latency
 * is covered by Prometheus (`chatai_backend_http_requests_total` and
 * `chatai_backend_http_request_duration_seconds`). Logging every mutation here
 * duplicated those rows without adding an admin-visible feature.
 */
export const requestLogger = (req: AuthRequest, res: Response, next: NextFunction) => {
  const startTime = Date.now()

  res.on('finish', async () => {
    if (res.statusCode < 500) return

    await writeLog({
      userId: req.userId,
      action: `${req.method} ${req.baseUrl || ''}${req.path}`,
      status: 'failed',
      method: req.method,
      path: req.originalUrl,
      ipAddress: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      latency: Date.now() - startTime,
      details: { statusCode: res.statusCode, error: res.statusMessage },
    })
  })

  next()
}
