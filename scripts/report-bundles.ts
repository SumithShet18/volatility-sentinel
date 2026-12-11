/**
 * Prints the size of every built chunk, so the route-level split can be
 * checked and reported (redesign plan §10, performance).
 *
 * Run with `npm run report:bundles` after `npm run build:web`.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const assets = join(repoRoot, 'apps', 'web', 'dist', 'assets');

if (!existsSync(assets)) {
  process.stderr.write('The web app is not built. Run "npm run build:web" first.\n');
  process.exit(1);
}

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

const chunks = walk(assets)
  .filter((file) => file.endsWith('.js') || file.endsWith('.css'))
  .map((file) => ({
    name: relative(assets, file),
    kb: statSync(file).size / 1024,
  }))
  .sort((a, b) => b.kb - a.kb);

const total = chunks.reduce((sum, chunk) => sum + chunk.kb, 0);

process.stdout.write('Chunk                Size\n');
for (const chunk of chunks) {
  process.stdout.write(`${chunk.name.padEnd(20)} ${chunk.kb.toFixed(2)} kB\n`);
}
process.stdout.write(`${'Total'.padEnd(20)} ${total.toFixed(2)} kB\n`);

const oversized = chunks.filter((chunk) => chunk.kb > 500);
if (oversized.length > 0) {
  process.stderr.write(
    `\n${oversized.length} chunk(s) are above 500 kB: ${oversized
      .map((chunk) => chunk.name)
      .join(', ')}\n`,
  );
  process.exit(1);
}
