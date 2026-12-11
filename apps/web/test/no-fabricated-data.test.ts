// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const srcRoot = join(webRoot, 'src');
const distRoot = join(webRoot, 'dist');

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

const sourceFiles = walk(srcRoot).filter((file) => /\.(ts|tsx)$/.test(file));

describe('the web app invents no data', () => {
  it('never uses Math.random for data', () => {
    const offenders = sourceFiles.filter((file) => {
      const source = readFileSync(file, 'utf8');
      return source.includes('Math.random(');
    });
    expect(offenders.map((file) => relative(webRoot, file))).toEqual([]);
  });

  it('has no demo, mock or sample data source in the production code', () => {
    const banned = /\b(demo|mock|fixture|sample|seed|dummy|fake)[a-z-]*\b/i;
    const offenders: string[] = [];

    for (const file of sourceFiles) {
      const name = file.split(/[\\/]/).pop() ?? '';
      if (banned.test(name)) {
        offenders.push(relative(webRoot, file));
        continue;
      }
      const source = readFileSync(file, 'utf8');
      // An import of a data module with one of those names is a demo source.
      for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
        if (banned.test(match[1] ?? '')) {
          offenders.push(`${relative(webRoot, file)} imports ${match[1]}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('ships application chunks without a random data source', () => {
    if (!existsSync(distRoot)) {
      // The bundle is built by `npm run build:web`; the source checks above
      // already cover the same ground when it is not present.
      expect(true).toBe(true);
      return;
    }
    // The vendor chunks are the libraries' own code: React and the charting
    // library use a random id for their own internals. The application chunks
    // are the code this app controls, and those may not invent a value.
    const applicationChunks = walk(join(distRoot, 'assets'))
      .filter((file) => file.endsWith('.js'))
      .filter((file) => {
        const name = file.split(/[\\/]/).pop() ?? '';
        return !name.startsWith('vendor-');
      });
    const offenders = applicationChunks.filter((file) =>
      readFileSync(file, 'utf8').includes('Math.random('),
    );
    expect(offenders.map((file) => relative(webRoot, file))).toEqual([]);
  });
});
