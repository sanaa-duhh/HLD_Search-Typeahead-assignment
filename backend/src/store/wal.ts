import * as fs from 'fs';
import * as path from 'path';
import type { WALEntry } from '../types';

const DATA_DIR = path.resolve(__dirname, '../../data');
const WAL_PATH = path.join(DATA_DIR, 'wal.log');

// Ensure the data directory exists the moment this module is first imported,
// so append() never fails due to a missing directory.
fs.mkdirSync(DATA_DIR, { recursive: true });

// ── append ────────────────────────────────────────────────────────────────────
//
// Write one WAL entry to disk before the query enters the in-memory batch queue.
//
// Why synchronous: the whole point of the WAL is crash durability. If we used
// an async append and the process crashed between the async call and the actual
// OS write, the entry would be missing from the log — defeating the purpose.
// appendFileSync blocks until the OS confirms the write, then we enqueue.
//
// Format: one JSON object per line (NDJSON). Each line is independently
// parseable, so a partial write of a single line (crash mid-write) corrupts
// only that line; every preceding line remains valid.
function append(entry: WALEntry): void {
  fs.appendFileSync(WAL_PATH, JSON.stringify(entry) + '\n', 'utf-8');
}

// ── replay ────────────────────────────────────────────────────────────────────
//
// Read all valid WAL entries accumulated since the last successful flush.
// Called once at startup, before jsonStore.load(), so recovered entries can be
// re-enqueued and flushed before the server begins serving traffic.
//
// Malformed lines — caused by the OS writing a partial line at the moment of a
// crash — are silently skipped. Every complete line written by append() is a
// valid JSON object, so only the last line can ever be partial.
function replay(): WALEntry[] {
  if (!fs.existsSync(WAL_PATH)) return [];

  const raw = fs.readFileSync(WAL_PATH, 'utf-8');
  const entries: WALEntry[] = [];

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as WALEntry;
      // Minimal shape guard: skip entries that cannot be re-enqueued.
      if (typeof parsed.query === 'string' && parsed.query.length > 0) {
        entries.push(parsed);
      }
    } catch {
      // Partial or corrupt line — skip and continue with the rest.
    }
  }

  return entries;
}

// ── clear ─────────────────────────────────────────────────────────────────────
//
// Truncate the WAL to zero bytes after a successful batch flush.
//
// Why truncate instead of delete: writeFileSync('', ...) is atomic from the
// caller's perspective and leaves the file in place, so the next append()
// never encounters a missing-file scenario. Deleting and recreating the file
// introduces a brief window where the file does not exist.
function clear(): void {
  fs.writeFileSync(WAL_PATH, '', 'utf-8');
}

export const wal = { append, replay, clear };
