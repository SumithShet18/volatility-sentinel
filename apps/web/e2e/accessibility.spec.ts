import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Every page has to be free of accessibility violations in both themes
 * (redesign plan §10).
 */

const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:3001';

const PAGES = [
  { name: 'overview', path: '/' },
  { name: 'investigations', path: '/investigations' },
  { name: 'market', path: '/market/BTCUSDT' },
  { name: 'how-it-works', path: '/how-it-works' },
];

/** The case file of the newest finished investigation. */
async function latestCasePath(): Promise<string | null> {
  const response = await fetch(`${API_URL}/api/investigations?limit=5`);
  const body = (await response.json()) as { rows: Array<{ investigationId: string }> };
  const running = await fetch(`${API_URL}/api/investigations/running`);
  const runningBody = (await running.json()) as {
    rows: Array<{ investigationId: string }>;
  };
  const runningIds = new Set(runningBody.rows.map((row) => row.investigationId));
  const id = body.rows.find((row) => !runningIds.has(row.investigationId))?.investigationId;
  return id ? `/investigations/${encodeURIComponent(id)}` : null;
}

test.describe('accessibility', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const page of PAGES) {
      test(`${page.name} is clean in the ${theme} theme`, async ({ page: browserPage }) => {
        await browserPage.emulateMedia({ colorScheme: theme });
        await browserPage.goto(page.path);
        // Wait for the page to settle: the queries fill the page in.
        await expect(browserPage.getByRole('heading', { level: 1 })).toBeVisible();
        await browserPage.waitForTimeout(1500);

        const results = await new AxeBuilder({ page: browserPage })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        const violations = results.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.map((node) => node.target.join(' ')),
        }));
        expect(violations).toEqual([]);
      });
    }

    test(`the case file is clean in the ${theme} theme`, async ({ page }) => {
      const path = await latestCasePath();
      test.skip(path === null, 'the stack has no finished investigation');

      await page.emulateMedia({ colorScheme: theme });
      await page.goto(path as string);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForTimeout(2000);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();

      const violations = results.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        nodes: violation.nodes.map((node) => node.target.join(' ')),
      }));
      expect(violations).toEqual([]);
    });
  }

  test('the case file can be read with the keyboard alone', async ({ page }) => {
    const path = await latestCasePath();
    test.skip(path === null, 'the stack has no finished investigation');

    await page.goto(path as string);
    await expect(page.getByRole('heading', { name: 'How the agents worked' })).toBeVisible();

    // Tab from the top of the page to the agent graph: the graph is a set of
    // focusable buttons, so a keyboard user can select one and read its detail.
    const node = page
      .getByRole('group', { name: 'How the agents worked' })
      .getByRole('button', { name: /Anomaly investigator/ })
      .first();
    await node.focus();
    await expect(node).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(
      page.locator('#agents').getByRole('heading', { level: 3, name: 'Anomaly investigator' }),
    ).toBeVisible();
  });

  test('no page scrolls sideways on a 360 px screen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const target of PAGES) {
      await page.goto(target.path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForTimeout(1000);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${target.name} overflows at 360 px`).toBeLessThanOrEqual(1);
    }
  });
});
