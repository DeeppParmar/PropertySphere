import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import YAML from 'yaml';
import { checkDbReady } from '../db/pool.js';
import { sendError, sendOk } from '../lib/errors.js';
import { metricsState } from '../middleware/requestId.js';

const router = Router();

function findOpenApiPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'docs', 'openapi.yaml'),
    path.resolve(process.cwd(), '..', 'docs', 'openapi.yaml'),
    path.resolve(import.meta.dirname, '..', '..', '..', 'docs', 'openapi.yaml'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

router.get('/health', (req, res) => {
  sendOk(req, res, { status: 'ok', service: 'propertysphere-api', uptimeSec: Math.round(process.uptime()) });
});

router.get('/ready', async (req, res) => {
  const dbReady = await checkDbReady();
  if (!dbReady) {
    sendError(req, res, 503, 'DB_UNAVAILABLE', 'Database connection failed readiness check');
    return;
  }
  sendOk(req, res, { status: 'ready', db: 'connected' });
});

router.get('/metrics', (req, res) => {
  const statusCounts: Record<string, number> = {};
  metricsState.byStatus.forEach((count, code) => {
    statusCounts[String(code)] = count;
  });
  sendOk(req, res, {
    uptimeSec: Math.round((Date.now() - metricsState.startedAt) / 1000),
    totalRequests: metricsState.totalRequests,
    totalErrors: metricsState.totalErrors,
    byStatus: statusCounts,
  });
});

router.get('/openapi.json', (req, res) => {
  const specPath = findOpenApiPath();
  if (!specPath) {
    sendError(req, res, 404, 'SPEC_NOT_FOUND', 'OpenAPI specification file not found');
    return;
  }
  const parsed = YAML.parse(fs.readFileSync(specPath, 'utf8'));
  res.json(parsed);
});

router.get('/docs', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>PropertySphere API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({ url: '/api/v1/openapi.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`);
});

export default router;
