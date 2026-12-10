import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface LimitationSection {
  heading: string;
  items: string[];
}

const LIMITATIONS_PATH =
  process.env.LIMITATIONS_PATH ??
  fileURLToPath(new URL('../../../docs/limitations.md', import.meta.url));

/**
 * Reads the bullet list from `docs/limitations.md`. The file is the single
 * source of truth: the product never keeps a second copy of the limitations,
 * so a missing file produces an empty list rather than a stale one.
 */
export function readLimitations(path: string = LIMITATIONS_PATH): LimitationSection[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  const sections: LimitationSection[] = [];
  let current: LimitationSection | null = null;
  let bullet: string[] = [];

  const flush = () => {
    if (current && bullet.length > 0) current.items.push(bullet.join(' ').trim());
    bullet = [];
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.startsWith('## ')) {
      flush();
      if (current) sections.push(current);
      current = { heading: line.slice(3).trim(), items: [] };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('- ')) {
      flush();
      bullet = [line.slice(2).trim()];
      continue;
    }
    if (bullet.length > 0 && line.trim().length > 0) {
      bullet.push(line.trim());
    }
  }
  flush();
  if (current) sections.push(current);
  return sections;
}
