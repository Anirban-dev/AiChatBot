import { Request, Response, NextFunction } from 'express';
import client from 'prom-client';

const register = new client.Registry();

client.collectDefaultMetrics({
  register,
  prefix: 'chatai_backend_',
});

const httpRequestsTotal = new client.Counter({
  name: 'chatai_backend_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'] as const,
  registers: [register],
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'chatai_backend_http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

const httpRequestsInFlight = new client.Gauge({
  name: 'chatai_backend_http_requests_in_flight',
  help: 'Number of HTTP requests currently in flight',
  labelNames: ['method'] as const,
  registers: [register],
});

function getRouteLabel(req: Request): string {
  if (req.route?.path) {
    const routePath = typeof req.route.path === 'string' ? req.route.path : String(req.route.path);
    return `${req.baseUrl || ''}${routePath}` || '/';
  }
  const rawPath = (req.originalUrl || req.path || '/').split('?')[0];
  return rawPath.replace(/\/[0-9a-fA-F]{24}(?=\/|$)/g, '/:id');
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (process.env.PROMETHEUS_METRICS_ENABLED === 'false' || req.path === '/metrics') {
    next();
    return;
  }

  const startTime = process.hrtime.bigint();
  httpRequestsInFlight.inc({ method: req.method });

  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - startTime) / 1e9;
    const labels = {
      method: req.method,
      route: getRouteLabel(req),
      status_code: String(res.statusCode),
    };

    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, durationSeconds);
    httpRequestsInFlight.dec({ method: req.method });
  });

  next();
}

export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  if (process.env.PROMETHEUS_METRICS_ENABLED === 'false') {
    res.status(404).end();
    return;
  }

  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    res.status(500).end(err instanceof Error ? err.message : 'Failed to collect metrics');
  }
}
