import { Request, Response, NextFunction } from 'express'
import { RateLimiterRedis } from 'rate-limiter-flexible'
import { redis } from './redis'

const userOrIp = (req: any): string => req.userId ?? req.ip

const TIER_MULTIPLIERS: Record<string, number> = {
  free: 1,
}

type ExpressMiddleware = (req: Request, res: Response, next: NextFunction) => void

function createTieredLimiter(opts: {
  keyPrefix: string
  windowSec: number
  max: number
  message?: string
  keyFn?: (req: any) => string
}): ExpressMiddleware {
  const { keyPrefix, windowSec, max, message, keyFn } = opts

  const instances: Record<string, ExpressMiddleware> = {}

  for (const [tier, multiplier] of Object.entries(TIER_MULTIPLIERS)) {
    const limiter = new RateLimiterRedis({
      storeClient: redis,
      keyPrefix: `${keyPrefix}:${tier}`,
      points: Math.ceil(max * multiplier),
      duration: windowSec,
    })

    instances[tier] = (req: Request, res: Response, next: NextFunction) => {
      const key = (keyFn ?? userOrIp)(req as any)
      limiter.consume(key)
        .then(() => next())
        .catch(() => {
          res.status(429).json({ error: message ?? 'Too many requests. Please try again later.' })
        })
    }
  }

  return (req: Request, res: Response, next: NextFunction) => {
    const tier: string = (req as any).userTier ?? 'free'
    const limiter = instances[tier] ?? instances.free
    return limiter(req, res, next)
  }
}

export const vgenLimiter = createTieredLimiter({
  keyPrefix: 'chat_switch',
  windowSec: 60,
  max: 60,
  keyFn: userOrIp,
})

export const genLimiter = createTieredLimiter({
  keyPrefix: 'gen_db_calls',
  windowSec: 60,
  max: 40,
  keyFn: userOrIp,
})

export const midLimiter = createTieredLimiter({
  keyPrefix: 'db_calls',
  windowSec: 60,
  max: 20,
  keyFn: userOrIp,
})

export const strictLimiter = createTieredLimiter({
  keyPrefix: 'ai_calls',
  windowSec: 60,
  max: 10,
  keyFn: userOrIp,
})

export const googleLoginLimiter = createTieredLimiter({
  keyPrefix: 'google_login',
  windowSec: 15 * 60,
  max: 10,
  message: 'Too many login attempts. Try again later.',
})

export const refreshLimiter = createTieredLimiter({
  keyPrefix: 'refresh',
  windowSec: 15 * 60,
  max: 30,
  keyFn: (req: any) => req.body?.refreshToken?.slice(-16) ?? req.ip,
})

export const globalIpLimiter = createTieredLimiter({
  keyPrefix: 'global_ip',
  windowSec: 60,
  max: 300,
  message: 'Too many requests from your network. Please slow down.',
})

export const authIpLimiter = createTieredLimiter({
  keyPrefix: 'auth_ip',
  windowSec: 15 * 60,
  max: 30,
  message: 'Too many attempts. Try again later.',
})
