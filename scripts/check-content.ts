/**
 * Fails the build when a banned jargon term appears in a heading.
 *
 * The redesign plan (§10, content check) requires that a visitor is never
 * met with detector jargon in a heading. The terms may still appear in the
 * body text, in the "How it works" page and in the "What is this?"
 * popovers, where they are explained.
 *
 * Run with `npm run check:content`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const webSrc = join(repoRoot, 'apps', 'web', 'src');

/** The terms a heading must not use. */
const BANNED = ['z-score', 'ewma', 'parkinson', 'kafka'];

/**
 * Files that are allowed to use the terms: the page that explains them, the
 * glossary and the popover that expands them.
 */
const ALLOWED = ['HowItWorksPage.tsx', 'glossary.ts', 'WhatIsThis.tsx'];

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else if (path.endsWith('.tsx')) files.push(path);
  }
  return files;
}

/** Strips the markup so only the words of the heading are checked. */
function textOf(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Hit {
  file: string;
  line: number;
  heading: string;
  term: string;
}

/**
 * Finds the headings of a source file: the `h1` to `h6` elements and the
 * props that carry a heading (`title`, `heading`).
 */
function headings(source: string): Array<{ line: number; heading: string }> {
  const found: Array<{ line: number; heading: string }> = [];
  const lineOf = (index: number) => source.slice(0, index).split('\n').length;

  const element = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g;
  for (const match of source.matchAll(element)) {
    found.push({ line: lineOf(match.index ?? 0), heading: textOf(match[1] ?? '') });
  }

  const prop = /\b(?:title|heading)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{"([^"]*)"\})/g;
  for (const match of source.matchAll(prop)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    if (value.length > 0) found.push({ line: lineOf(match.index ?? 0), heading: value });
  }

  return found;
}

const hits: Hit[] = [];
for (const file of walk(webSrc)) {
  const name = file.split(/[\\/]/).pop() ?? '';
  if (ALLOWED.includes(name)) continue;
  const source = readFileSync(file, 'utf8');
  for (const heading of headings(source)) {
    const lower = heading.heading.toLowerCase();
    for (const term of BANNED) {
      if (lower.includes(term)) {
        hits.push({
          file: relative(repoRoot, file),
          line: heading.line,
          heading: heading.heading,
          term,
        });
      }
    }
  }
}

if (hits.length > 0) {
  for (const hit of hits) {
    process.stderr.write(
      `${hit.file}:${hit.line} uses "${hit.term}" in a heading: ${hit.heading}\n`,
    );
  }
  process.stderr.write(
    '\nThese terms may only appear in the body text, in "How it works" or in a "What is this?" popover.\n',
  );
  process.exit(1);
}

process.stdout.write('Content check passed: no banned jargon in any heading.\n');
