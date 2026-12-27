import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4322',
    ...(process.env.HIMALAYAN_BROWSER_CHANNEL
      ? { channel: process.env.HIMALAYAN_BROWSER_CHANNEL }
      : {}),
    ...(process.env.HIMALAYAN_BROWSER_EXECUTABLE
      ? {
          launchOptions: {
            executablePath: process.env.HIMALAYAN_BROWSER_EXECUTABLE,
          },
        }
      : {}),
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command:
        'pnpm --filter @himalayan/api exec wrangler d1 migrations apply DB --local --persist-to ../../.cache/browser-d1 && ' +
        'pnpm --filter @himalayan/api exec wrangler dev --local --ip 127.0.0.1 --port 8788 --name himalayan-ride-test --persist-to ../../.cache/browser-d1',
      url: 'http://127.0.0.1:8788/api/v1/health',
      timeout: 90_000,
    },
    {
      command:
        'pnpm --filter @himalayan/web exec wrangler pages dev dist --ip 127.0.0.1 --port 4322 --service API=himalayan-ride-test',
      url: 'http://127.0.0.1:4322/api/v1/health',
      timeout: 90_000,
    },
  ],
});
