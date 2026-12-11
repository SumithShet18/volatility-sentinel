import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Writes the screenshots of every page, light and dark, desktop and mobile,
 * under `docs/screenshots/` (redesign plan §10).
 */

const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:3001';
const screenshotDir = fileURLToPath(new URL('../../../docs/screenshots', import.meta.url));

const PAGES = [
  { name: 'overview', path: '/' },
  { name: 'investigations', path: '/investigations' },
  { name: 'market', path: '/market/BTCUSDT' },
  { name: 'how-it-works', path: '/how-it-works' },
];

/** The case file of the newest finished investigation, so the shot is real. */
async function latestCasePath(): Promise<string | null> {
  const [list, running] = await Promise.all([
    fetch(`${API_URL}/api/investigations?limit=10`).then(
      (response) => response.json() as Promise<{ rows: Array<{ investigationId: string }> }>,
    ),
    fetch(`${API_URL}/api/investigations/running`).then(
      (response) => response.json() as Promise<{ rows: Array<{ investigationId: string }> }>,
    ),
  ]);
  const runningIds = new Set(running.rows.map((row) => row.investigationId));
  const id = list.rows.find((row) => !runningIds.has(row.investigationId))?.investigationId;
  return id ? `/investigations/${encodeURIComponent(id)}` : null;
}

test.describe('screenshots', () => {
  test('every page is captured in both themes', async ({ page }, testInfo) => {
    mkdirSync(screenshotDir, { recursive: true });

    const casePath = await latestCasePath();
    const targets = casePath ? [...PAGES, { name: 'case-file', path: casePath }] : PAGES;
    const device = testInfo.project.name === 'mobile' ? 'mobile' : 'desktop';

    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const target of targets) {
        // The pipeline answer carries the stage health; wait for it so the
        // shot shows the measured state, not the loading state.
        const pipeline = page
          .waitForResponse((response) => response.url().includes('/api/pipeline'), {
            timeout: 30000,
          })
          .catch(() => null);
        await page.goto(target.path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await pipeline;
        await page.waitForTimeout(500);
        await page.screenshot({
          path: join(screenshotDir, `${target.name}-${theme}-${device}.png`),
          fullPage: true,
        });
      }
    }
  });
});
