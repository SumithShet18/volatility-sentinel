// One-off recording of the Overview for the README (redesign plan W6).
// Run with: node scripts/record-demo.mjs
import { chromium } from '@playwright/test';
import { copyFile, mkdir } from 'node:fs/promises';
import process from 'node:process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const output = `${root}/docs/demo.webm`;
const url = process.env.DEMO_URL ?? 'http://localhost:3001/';

await mkdir(dirname(output), { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: `${root}/docs/.demo-tmp`, size: { width: 1280, height: 800 } },
});
const page = await context.newPage();
const pipeline = page
  .waitForResponse((response) => response.url().includes('/api/pipeline'), { timeout: 30000 })
  .catch(() => null);
await page.goto(url);
await pipeline;
await page.waitForTimeout(1500);
for (let y = 0; y <= 1600; y += 200) {
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
}
await page.waitForTimeout(1200);
const video = page.video();
await context.close();
const recorded = await video.path();
await copyFile(recorded, output);
await browser.close();
process.stdout.write(`wrote ${output}\n`);
