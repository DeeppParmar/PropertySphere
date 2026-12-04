import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { AppError, sendError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import analyticsAdminRouter from './routes/analyticsAdmin.js';
import applicationsRouter from './routes/applications.js';
import authRouter from './routes/auth.js';
import billingRouter from './routes/billing.js';
import documentsRouter from './routes/documents.js';
import healthRouter from './routes/health.js';
import inquiriesVisitsRouter from './routes/inquiriesVisits.js';
import leasesRouter from './routes/leases.js';
import listingsRouter from './routes/listings.js';
import maintenanceRouter from './routes/maintenance.js';
import propertiesRouter from './routes/properties.js';

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(requestIdMiddleware);

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: process.env.NODE_ENV === 'test' ? 500 : 60,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/api/v1', healthRouter);
  app.use('/api/v1/auth', authLimiter, authRouter);
  app.use('/api/v1/properties', propertiesRouter);
  app.use('/api/v1/listings', listingsRouter);
  app.use('/api/v1', inquiriesVisitsRouter);
  app.use('/api/v1/applications', applicationsRouter);
  app.use('/api/v1/leases', leasesRouter);
  app.use('/api/v1', billingRouter);
  app.use('/api/v1/maintenance', maintenanceRouter);
  app.use('/api/v1/documents', documentsRouter);
  app.use('/api/v1', analyticsAdminRouter);

  app.use((req, res) => {
    sendError(req, res, 404, 'ROUTE_NOT_FOUND', `No route matches ${req.method} ${req.originalUrl}`);
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      sendError(req, res, err.statusCode, err.code, err.message, err.details);
      return;
    }
    const pgErr = err as { code?: string; message?: string };
    if (pgErr?.code === '23P01') {
      sendError(req, res, 409, 'OVERLAPPING_LEASE', 'Overlapping active lease is prohibited for a unit');
      return;
    }
    if (pgErr?.code === '23505') {
      sendError(req, res, 409, 'DUPLICATE_CONFLICT', 'Resource conflict: duplicate record');
      return;
    }
    logger.error({ err: pgErr?.message ?? 'unknown', path: req.originalUrl }, 'unhandled_error');
    sendError(req, res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred');
  });

  return app;
}
