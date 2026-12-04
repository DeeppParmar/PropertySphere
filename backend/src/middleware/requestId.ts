import type { NextFunction, Request, Response } from 'express';
import { newId } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';

export const metricsState = {
  startedAt: Date.now(),
  totalRequests: 0,
  totalErrors: 0,
  byStatus: new Map<number, number>(),
};

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const requestId = typeof incoming === 'string' && incoming.trim() ? incoming.trim() : newId('req');
  req.headers['x-request-id'] = requestId;
  res.setHeader('X-Request-Id', requestId);

  const started = Date.now();
  metricsState.totalRequests += 1;

  res.on('finish', () => {
    const code = res.statusCode;
    metricsState.byStatus.set(code, (metricsState.byStatus.get(code) ?? 0) + 1);
    if (code >= 500) metricsState.totalErrors += 1;
    logger.info(
      {
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: code,
        durationMs: Date.now() - started,
      },
      'http_request'
    );
  });

  next();
}
