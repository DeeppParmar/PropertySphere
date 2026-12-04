import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  use: {
    baseURL: 'http://127.0.0.1:3033',
    viewport: { width: 1440, height: 900 },
    video: 'on',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npx next start -p 3033 -H 127.0.0.1',
    url: 'http://127.0.0.1:3033',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'production',
      JWT_SECRET: 'e2e-test-jwt-secret-32-chars-minimum-ok',
      JWT_REFRESH_SECRET: 'e2e-test-refresh-secret-32-chars-minimum',
      WEBHOOK_SECRET: 'e2e-test-webhook-secret-32-chars-minimum',
      DOCUMENT_SIGNING_SECRET: 'e2e-test-doc-secret-32-chars-minimum',
      PGLITE_DATA_DIR: 'memory',
    },
  },
});
