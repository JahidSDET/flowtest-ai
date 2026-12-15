import { defineConfig } from '@playwright/test';

const PORT = 8099;
const WEB = 3099;
const API = 4099;
const dbUrl = process.env.DATABASE_URL;
if (!dbUrl)
  throw new Error('Set DATABASE_URL to a database that can be wiped (migrations applied).');

export default defineConfig({
  testDir: './tests',
  // One install, one journey: tests run in order and share the database.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  globalSetup: './global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    // CI and the sandbox both use the browser that is already installed when this is set.
    launchOptions: process.env.FLOWTEST_BROWSER_PATH
      ? { executablePath: process.env.FLOWTEST_BROWSER_PATH }
      : {},
  },
  webServer: [
    {
      command: 'node ../apps/api/dist/main.js',
      url: `http://127.0.0.1:${API}/api/v1/health/ready`,
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'production',
        PORT: String(API),
        DATABASE_URL: dbUrl,
        APP_URL: `http://localhost:${PORT}`,
        BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret',
        ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
        STORAGE_PATH: '.e2e-storage',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: `pnpm --filter @flowtest/web exec next start -p ${WEB}`,
      url: `http://127.0.0.1:${WEB}/sign-in`,
      reuseExistingServer: false,
    },
    {
      command: 'node proxy.mjs',
      url: `http://127.0.0.1:${PORT}/api/v1/health`,
      reuseExistingServer: false,
      env: { E2E_PORT: String(PORT), E2E_WEB_PORT: String(WEB), E2E_API_PORT: String(API) },
    },
  ],
});
