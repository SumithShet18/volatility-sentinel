import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * Loads the local `.env` so the operator journey can use the admin token
 * without the secret ever entering the repository. A value that is already
 * in the environment wins, so CI can set its own token.
 */
function loadEnv(): void {
  const path = join(repoRoot, '.env');
  if (!existsSync(path)) return;
  // Split on either ending: a Windows checkout writes CRLF, and a value read
  // with a trailing `\r` is not the token the API compares.
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    if (process.env[key] === undefined) process.env[key] = raw.trim();
  }
}

loadEnv();

// The Vite dev server binds the IPv6 loopback, so the web app is reached
// through `localhost` and the API through its IPv4 address.
const WEB_URL = process.env.E2E_WEB_URL ?? 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:3001';

export default defineConfig({
  testDir: join(repoRoot, 'apps', 'web', 'e2e'),
  outputDir: join(repoRoot, 'apps', 'web', 'test-results'),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // The journeys share one stack, so they run one after the other.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 5'] },
    },
  ],
  webServer: {
    command: 'npm run dev:web',
    url: WEB_URL,
    reuseExistingServer: true,
    timeout: 180_000,
    env: { API_URL },
  },
});
