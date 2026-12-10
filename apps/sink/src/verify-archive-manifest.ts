import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCandleCsvDetailed } from './archive-candles.js';
import {
  sha256Hex,
  verifyManifestEntry,
  type ManifestEntry,
  type ManifestVerification,
} from './archive-manifest.js';

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

const manifestPath =
  argument('manifest') ??
  fileURLToPath(
    new URL('../../../infra/archive/binance-1m-2020-2022.manifest.json', import.meta.url),
  );
const directory = argument('dir') ?? process.env.CANDLE_DIR ?? 'data/raw';
const jsonOut =
  argument('json-out') ??
  fileURLToPath(
    new URL('../../../eval/results/archive-manifest-verification.json', import.meta.url),
  );
const markdownOut =
  argument('markdown-out') ??
  fileURLToPath(new URL('../../../docs/archive-manifest-verification.md', import.meta.url));

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: ManifestEntry[] };

function locate(symbol: string, fileName: string): string | null {
  for (const candidate of [join(directory, symbol, fileName), join(directory, fileName)]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Counts the open times that the file repeats. */
function countDuplicateOpenTimes(rows: ReadonlyArray<{ openTime: number }>): number {
  const seen = new Set<number>();
  let duplicates = 0;
  for (const row of rows) {
    if (seen.has(row.openTime)) duplicates += 1;
    else seen.add(row.openTime);
  }
  return duplicates;
}

const verifications: ManifestVerification[] = [];
for (const entry of manifest.files) {
  const path = locate(entry.symbol, entry.fileName);
  if (path === null) {
    verifications.push(verifyManifestEntry(entry, null));
    console.log(`${entry.fileName}: MISSING`);
    continue;
  }

  const bytes = readFileSync(path);
  const parsed = parseCandleCsvDetailed(bytes.toString('utf8'), entry.symbol);
  const result = verifyManifestEntry(entry, {
    sha256: sha256Hex(bytes),
    bytes: bytes.byteLength,
    rows: parsed.rows.length,
    duplicateOpenTimes: countDuplicateOpenTimes(parsed.rows),
  });
  verifications.push(result);
  console.log(
    `${basename(path)}: ${result.ok ? 'ok' : result.problems.join(', ')} ` +
      `(${parsed.rows.length} rows, ${parsed.skippedPlaceholders} placeholders skipped)`,
  );
}

const verified = verifications.filter((entry) => entry.ok).length;
const failed = verifications.length - verified;
const duplicateOpenTimes = verifications.reduce(
  (total, entry) => total + (entry.actual?.duplicateOpenTimes ?? 0),
  0,
);
const generatedAt = new Date().toISOString();

mkdirSync(dirname(jsonOut), { recursive: true });
writeFileSync(
  jsonOut,
  `${JSON.stringify(
    {
      generatedAt,
      directory,
      manifestPath: basename(manifestPath),
      files: verifications.length,
      verified,
      failed,
      duplicateOpenTimes,
      entries: verifications,
    },
    null,
    2,
  )}\n`,
  'utf8',
);

const markdown = [
  '# Archive manifest verification',
  '',
  `Generated at ${generatedAt}.`,
  '',
  `Manifest: \`${basename(manifestPath)}\` (${verifications.length} files). ` +
    `Source directory: \`${directory}\`.`,
  '',
  `Files whose SHA-256, byte count and row count all matched the manifest: **${verified}** of ` +
    `**${verifications.length}**. Files with a problem: **${failed}**. ` +
    `Duplicate open times found in the source files: **${duplicateOpenTimes}**.`,
  '',
  failed === 0
    ? 'Every file in the pinned manifest is present on disk and byte-identical to the pinned hash.'
    : 'The table below lists every file that did not match the pinned manifest.',
  '',
  '| File | Symbol | Status | Problems |',
  '| --- | --- | --- | --- |',
  ...verifications.map(
    (entry) =>
      `| ${entry.fileName} | ${entry.symbol} | ${entry.ok ? 'ok' : 'failed'} | ` +
      `${entry.problems.length === 0 ? '-' : entry.problems.join('; ')} |`,
  ),
  '',
].join('\n');

mkdirSync(dirname(markdownOut), { recursive: true });
writeFileSync(markdownOut, `${markdown}\n`, 'utf8');

console.log(
  `\nverified ${verified}/${verifications.length} archive files; ` +
    `wrote ${jsonOut} and ${markdownOut}`,
);
if (failed > 0) process.exitCode = 1;
