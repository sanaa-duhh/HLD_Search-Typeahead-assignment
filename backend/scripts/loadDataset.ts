/**
 * Dataset loader — converts a CSV of search queries into data/queries.json.
 *
 * Usage:
 *   npx ts-node scripts/loadDataset.ts <path-to-input.csv>
 *
 * Supported CSV formats:
 *
 *   Format A — pre-aggregated (header required):
 *     query,count
 *     iphone,100000
 *     samsung,85000
 *
 *   Format B — raw query log (one query per line, no header):
 *     iphone
 *     samsung
 *     iphone
 *     laptop
 *     (duplicate rows are counted and aggregated)
 *
 * Format is auto-detected from the first line.
 * Output: data/queries.json — ready for jsonStore.load().
 */

import * as fs       from 'fs';
import * as path     from 'path';
import * as readline from 'readline';

// ── Config ────────────────────────────────────────────────────────────────────

const INPUT_PATH  = process.argv[2];
const OUTPUT_PATH = path.resolve(__dirname, '../data/queries.json');
const DATA_DIR    = path.dirname(OUTPUT_PATH);

const MAX_UNIQUE_QUERIES = 150_000; // cap to keep jsonStore load fast
const MIN_QUERY_LENGTH   = 2;       // single-character entries are noise

// ── Helpers ───────────────────────────────────────────────────────────────────

function normalize(raw: string): string {
  return raw.trim().toLowerCase();
}

// Detect Format A by checking whether the first line looks like a "query,count"
// header. The check is intentionally loose — any header containing the word
// "count" (case-insensitive) in the second column is treated as Format A.
function isAggregatedHeader(firstLine: string): boolean {
  const parts = firstLine.split(',');
  return (
    parts.length >= 2 &&
    parts[1].trim().toLowerCase().includes('count')
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {

  if (!INPUT_PATH) {
    console.error('Usage: npx ts-node scripts/loadDataset.ts <path-to-input.csv>');
    console.error('');
    console.error('Recommended dataset (no login required):');
    console.error('  Wikipedia page titles — ~7 M entries, take first 150 k');
    console.error('  curl https://dumps.wikimedia.org/enwiki/latest/enwiki-latest-all-titles-in-ns0.gz \\');
    console.error('    | gunzip | head -n 200000 | sed "s/_/ /g" > dataset/queries.txt');
    console.error('  npx ts-node scripts/loadDataset.ts dataset/queries.txt');
    process.exit(1);
  }

  if (!fs.existsSync(INPUT_PATH)) {
    console.error(`Input file not found: ${INPUT_PATH}`);
    process.exit(1);
  }

  // ── Pass 1: read and aggregate ───────────────────────────────────────────

  const counts = new Map<string, number>(); // query → total count
  let rowsProcessed = 0;
  let rowsSkipped   = 0;
  let formatDetected: 'aggregated' | 'raw' | 'unknown' = 'unknown';

  const rl = readline.createInterface({
    input:     fs.createReadStream(INPUT_PATH, 'utf-8'),
    crlfDelay: Infinity,
  });

  let lineIndex = 0;

  for await (const line of rl) {
    const trimmed = line.trim();

    // ── First line: detect format ──────────────────────────────────────────
    if (lineIndex === 0) {
      if (isAggregatedHeader(trimmed)) {
        formatDetected = 'aggregated';
        lineIndex++;
        continue; // skip header row, don't count it as processed
      } else {
        // No recognisable header — treat every line as a raw query.
        formatDetected = 'raw';
        // Fall through and process this line as a query.
      }
    }

    lineIndex++;

    if (!trimmed) {
      rowsSkipped++;
      continue;
    }

    rowsProcessed++;

    // ── Format A: query,count ──────────────────────────────────────────────
    if (formatDetected === 'aggregated') {
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx === -1) { rowsSkipped++; rowsProcessed--; continue; }

      const rawQuery = trimmed.slice(0, commaIdx);
      const rawCount = trimmed.slice(commaIdx + 1).trim();
      const count    = parseInt(rawCount, 10);

      if (isNaN(count) || count <= 0) { rowsSkipped++; rowsProcessed--; continue; }

      const query = normalize(rawQuery);
      if (query.length < MIN_QUERY_LENGTH) { rowsSkipped++; rowsProcessed--; continue; }

      counts.set(query, (counts.get(query) ?? 0) + count);

    // ── Format B: one query per line ───────────────────────────────────────
    } else {
      // For multi-column TSV/CSV rows, only the first column is the query.
      const query = normalize(trimmed.split(/[\t,]/)[0]);
      if (query.length < MIN_QUERY_LENGTH) { rowsSkipped++; rowsProcessed--; continue; }

      counts.set(query, (counts.get(query) ?? 0) + 1);
    }

    // Stop collecting new keys once we hit the cap, but keep aggregating
    // counts for queries already seen. Enforced loosely via an early break.
    if (counts.size >= MAX_UNIQUE_QUERIES && formatDetected === 'raw') break;
  }

  // ── Sort and cap ───────────────────────────────────────────────────────────

  const sorted = Array.from(counts.entries())
    .sort(([, a], [, b]) => b - a)     // highest count first
    .slice(0, MAX_UNIQUE_QUERIES);

  // ── Build output ───────────────────────────────────────────────────────────

  // recentCount starts at 0 for all dataset queries.
  // These are historical records; recency will accumulate through live searches.
  const queries = sorted.map(([query, count]) => ({
    query,
    count,
    recentCount: 0,
  }));

  const output = {
    version:   1,
    updatedAt: new Date().toISOString(),
    queries,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2), 'utf-8');

  // ── Summary ────────────────────────────────────────────────────────────────

  const maxCount = queries[0]?.count  ?? 0;
  const minCount = queries.at(-1)?.count ?? 0;

  console.log('');
  console.log('Dataset loaded successfully.');
  console.log(`  Format detected : ${formatDetected}`);
  console.log(`  Rows processed  : ${rowsProcessed.toLocaleString()}`);
  console.log(`  Rows skipped    : ${rowsSkipped.toLocaleString()}`);
  console.log(`  Unique queries  : ${queries.length.toLocaleString()}`);
  console.log(`  Count range     : ${minCount.toLocaleString()} – ${maxCount.toLocaleString()}`);
  console.log(`  Output          : ${OUTPUT_PATH}`);
  console.log('');
  console.log('Run the backend to start the server:');
  console.log('  npm run dev');
}

main().catch(err => {
  console.error('Fatal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
