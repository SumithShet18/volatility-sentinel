import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

/**
 * The journeys of the redesign plan (§10). They run against the local stack:
 * the API on 3001 and the web app on 3000.
 *
 * The stack has to be running without an LLM key and with the news
 * cassettes, so a journey costs nothing:
 *
 *   $env:GEMINI_API_KEY = ''
 *   $env:OPENROUTER_API_KEY = ''
 *   $env:NEWS_PROVIDER = 'cassette'
 *   npm run dev:api
 *   npm run dev:agents
 *   npm run dev:web
 */

const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:3001';

/**
 * The operator token and database URL come from the git-ignored `.env`. The
 * test worker does not always inherit what the config set, so the file is
 * read here as well; an explicit environment value still wins.
 */
function localEnv(name: string): string {
  const fromProcess = process.env[name];
  if (fromProcess) return fromProcess;
  const path = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (!existsSync(path)) return '';
  // Split on either ending: a Windows checkout writes CRLF.
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (match && match[1] === name) return match[2].trim();
  }
  return '';
}

const ADMIN_TOKEN = localEnv('ADMIN_API_TOKEN');

function databaseUrl(): string {
  return localEnv('DATABASE_URL');
}

async function withDatabase<T>(work: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: databaseUrl() });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

async function latestInvestigationId(): Promise<string> {
  const [list, running] = await Promise.all([
    fetch(`${API_URL}/api/investigations?limit=10`).then(
      (response) => response.json() as Promise<{ rows: Array<{ investigationId: string }> }>,
    ),
    fetch(`${API_URL}/api/investigations/running`).then(
      (response) => response.json() as Promise<{ rows: Array<{ investigationId: string }> }>,
    ),
  ]);
  const runningIds = new Set(running.rows.map((row) => row.investigationId));
  // A running case has no report yet, so the report journeys read the newest
  // finished one.
  const id = list.rows.find((row) => !runningIds.has(row.investigationId))?.investigationId;
  if (!id) throw new Error('the stack has no finished investigation to open');
  return id;
}

/** Waits until the API answers, so a test never fails on a cold start. */
async function waitForApi(page: Page): Promise<void> {
  await page.request.get(`${API_URL}/healthz`);
}

test.describe('the visitor journeys', () => {
  test('the overview loads and explains what the system does', async ({ page }) => {
    await waitForApi(page);
    await page.goto('/');

    await expect(
      page.getByRole('heading', { level: 1, name: 'Volatility Sentinel' }),
    ).toBeVisible();
    await expect(
      page.getByText('a team of AI agents investigates why', { exact: false }),
    ).toBeVisible();
    // The three steps are the onboarding: detect, investigate, verify.
    await expect(page.getByRole('heading', { name: 'Detect' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Investigate' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Verify' })).toBeVisible();
    // The disclaimer is on every page.
    await expect(page.getByText('Monitoring only. Not financial or trading advice.')).toBeVisible();
  });

  test('the visitor opens the latest investigation and reads the case file', async ({ page }) => {
    await waitForApi(page);
    await page.goto('/investigations');

    const firstCase = page.getByRole('link', { name: /Open case file/ }).first();
    await expect(firstCase).toBeVisible();
    await firstCase.click();

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Verdict' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How the agents worked' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Evidence' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Trust checks' })).toBeVisible();
  });

  test('a skipped agent explains why it was skipped', async ({ page }) => {
    await waitForApi(page);
    const id = await latestInvestigationId();
    await page.goto(`/investigations/${encodeURIComponent(id)}`);

    const skipped = page.getByRole('button', { name: /Skipped/ }).first();
    await expect(skipped).toBeVisible();
    // The stored plan gives the reason, and the node carries it in its name.
    await expect(skipped).toHaveAccessibleName(/not part of|not needed|did not run/i);
    await skipped.click();

    await expect(
      page.getByText('This agent did not produce a finding for this investigation.'),
    ).toBeVisible();
  });

  test('the evidence section lists the sources or says there are none', async ({ page }) => {
    await waitForApi(page);
    const id = await latestInvestigationId();
    await page.goto(`/investigations/${encodeURIComponent(id)}`);

    const evidence = page.getByRole('heading', { name: 'Evidence' });
    await evidence.scrollIntoViewIfNeeded();
    await expect(page.getByRole('heading', { name: 'News sources' })).toBeVisible();
    // Either the sources are listed or the page says plainly that there are none.
    await expect(page.getByText(/No news evidence found|came from the news tool/)).toBeVisible();
  });

  test('the fact check shows how many numbers were traced back', async ({ page }) => {
    await waitForApi(page);
    const id = await latestInvestigationId();
    await page.goto(`/investigations/${encodeURIComponent(id)}`);

    await expect(page.getByRole('heading', { name: 'Fact check' })).toBeVisible();
    await expect(page.getByText(/of the numbers in the report were traced back/)).toBeVisible();
  });

  test('the theme toggle switches between light and dark', async ({ page }) => {
    await waitForApi(page);
    await page.goto('/');

    const toggle = page.getByRole('button', { name: /Change the theme/ });
    await toggle.click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();

    await expect(page.locator('html')).toHaveClass(/dark/);

    await toggle.click();
    await page.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('a deep link opens directly and Back returns to the overview', async ({ page }) => {
    await waitForApi(page);
    await page.goto('/');
    await page.goto('/market/BTCUSDT');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Volatility Sentinel' }),
    ).toBeVisible();
  });
});

test.describe('the operator journey', () => {
  // The operator controls live behind the header menu on a phone; the
  // desktop project covers the approval workflow end to end.
  test.skip(({ isMobile }) => isMobile === true, 'desktop only');
  test.skip(!ADMIN_TOKEN, 'no admin token is configured for this run');

  test('the operator approves a pending proposal', async ({ page }) => {
    await waitForApi(page);
    const investigationId = await latestInvestigationId();
    const proposalId = `e2e-${Date.now()}`;

    await withDatabase(async (pool) => {
      await pool.query(
        `INSERT INTO threshold_proposals
           (id, investigation_id, created_at, base_config_version, proposed,
            rationale, evidence, status, decided_at, decided_by)
         VALUES ($1, $2, now(), 'e2e-config', $3::jsonb, $4, $5::jsonb, 'pending', null, null)`,
        [
          proposalId,
          investigationId,
          JSON.stringify({ elevatedZ: 2.5, highZ: 4, exitZ: 1.5, cooldownMinutes: 30 }),
          'The e2e journey seeded this proposal.',
          JSON.stringify(['https://example.com/e2e-evidence']),
        ],
      );
    });

    try {
      await page.goto(`/investigations/${encodeURIComponent(investigationId)}`);
      await page.getByRole('button', { name: 'Operator' }).click();
      await page.getByLabel('Admin token').fill(ADMIN_TOKEN);
      await page.getByRole('button', { name: 'Turn on operator mode' }).click();

      const approve = page.getByRole('button', { name: 'Approve this proposal' });
      await expect(approve).toBeVisible();
      await approve.click();

      await expect(page.getByText(/approved/i).first()).toBeVisible();

      const status = await withDatabase(async (pool) => {
        const result = await pool.query<{ status: string }>(
          'SELECT status FROM threshold_proposals WHERE id = $1',
          [proposalId],
        );
        return result.rows[0]?.status;
      });
      expect(status).toBe('approved');
    } finally {
      await withDatabase(async (pool) => {
        await pool.query('DELETE FROM threshold_proposals WHERE id = $1', [proposalId]);
      });
    }
  });

  test('live progress appears during a manual investigation', async ({ page }) => {
    await waitForApi(page);
    const alerts = await fetch(`${API_URL}/api/alerts?type=open&limit=1`);
    const alertBody = (await alerts.json()) as { rows: Array<{ alertId: string }> };
    const alertId = alertBody.rows[0]?.alertId;
    test.skip(!alertId, 'the stack has no open alert to re-investigate');

    // Open the list first so its polling is already running when the case starts.
    await page.goto('/investigations');
    await expect(page.getByRole('heading', { level: 1, name: 'Investigations' })).toBeVisible();

    const response = await fetch(`${API_URL}/api/admin/investigations`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ADMIN_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ alertId, requestedBy: 'e2e' }),
    });
    expect(response.status).toBe(202);
    const accepted = (await response.json()) as { requestId: string };

    // The running list shows the case while it works.
    await expect(page.getByText('Running now')).toBeVisible({ timeout: 90_000 });

    // The case file shows the recorded steps. While the run is still going a
    // live timeline fills itself in; after it finishes the same steps stay.
    const caseId = `${alertId}:manual:${accepted.requestId}`;
    await page.goto(`/investigations/${encodeURIComponent(caseId)}`);
    await expect(page.getByText(/The plan was written/)).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 90_000 });
  });
});
