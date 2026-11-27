import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  reporter: [['line']],
  timeout: 30_000,
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    { command: 'npm run dev', url: 'http://localhost:3000/admin', reuseExistingServer: true, timeout: 120_000 },
    { command: 'node scripts/local-auth-server.mjs', url: 'http://localhost:8788/health', reuseExistingServer: true, timeout: 30_000 },
  ],
});
