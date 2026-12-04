const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production' || nodeEnv === 'staging';

function requireSecret(name: string, devFallback: string): string {
  const val = process.env[name]?.trim();
  if (val) return val;
  if (isProd) {
    throw new Error(`Missing required secret environment variable ${name} in ${nodeEnv}`);
  }
  return devFallback;
}

export const env = {
  nodeEnv,
  isProd,
  isVercel: Boolean(process.env.VERCEL),
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL?.trim() || '',
  pythonServiceUrl: process.env.PYTHON_SERVICE_URL?.trim() ?? (isProd ? '' : 'http://127.0.0.1:8000'),
  corsOrigin: process.env.CORS_ORIGIN?.trim() || 'http://localhost:3000',
  jwtSecret: requireSecret('JWT_SECRET', 'propertysphere-dev-jwt-access-secret-2026'),
  jwtRefreshSecret: requireSecret('JWT_REFRESH_SECRET', 'propertysphere-dev-jwt-refresh-secret-2026'),
  webhookSecret: requireSecret('WEBHOOK_SECRET', 'propertysphere-dev-webhook-secret-2026'),
  documentSigningSecret: requireSecret('DOCUMENT_SIGNING_SECRET', 'propertysphere-dev-doc-secret-2026'),
  accessTokenTtl: '30m',
  refreshTokenTtlDays: 7,
} as const;
