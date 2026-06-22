import * as fs from 'fs';
import * as path from 'path';
import type { QueryRecord, QueryStore } from '../types';

const DATA_DIR   = path.resolve(__dirname, '../../data');
const STORE_PATH = path.join(DATA_DIR, 'queries.json');
const TEMP_PATH  = path.join(DATA_DIR, 'queries.tmp.json');

// Live in-memory store — sole runtime source of truth.
// Never read queries.json after startup; all reads go through this Map.
const store = new Map<string, QueryRecord>();

// ── Startup ───────────────────────────────────────────────────────────────────

// Called once during server startup before any requests are served.
// Synchronous: blocking here is acceptable because no traffic is flowing yet.
function load(): void {
  if (!fs.existsSync(STORE_PATH)) {
    // First run or pre-dataset-load; start with an empty store.
    return;
  }
  const parsed: QueryStore = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
  store.clear();
  for (const record of parsed.queries) {
    // Spread to own the copy — prevents external mutation of the JSON object.
    store.set(record.query, { ...record });
  }
}

// ── Read accessors (O(1), called on every suggest/search request) ─────────────

function get(query: string): QueryRecord | undefined {
  return store.get(query);
}

function has(query: string): boolean {
  return store.has(query);
}

// Returns live object references — callers must not mutate.
// The array itself is a snapshot (safe to iterate while flush is pending).
function getAll(): QueryRecord[] {
  return Array.from(store.values());
}

function size(): number {
  return store.size;
}

// ── Write operations (called during batch flush, not on the request path) ─────

// Apply count/recentCount deltas accumulated in the batch queue.
// Creates a new record if the query is not yet in the store.
function upsert(query: string, countDelta: number, recentDelta: number): QueryRecord {
  const existing = store.get(query);
  if (existing) {
    existing.count       += countDelta;
    existing.recentCount += recentDelta;
    return existing;
  }
  const fresh: QueryRecord = { query, count: countDelta, recentCount: recentDelta };
  store.set(query, fresh);
  return fresh;
}

// Multiply every record's recentCount by factor (e.g. 0.9).
// Called once per flush cycle to decay recent-search weights.
// Rounds to 2 decimal places to avoid float accumulation drift.
function applyDecay(factor: number): void {
  for (const record of store.values()) {
    record.recentCount = Math.round(record.recentCount * factor * 100) / 100;
  }
}

// ── Persistence ───────────────────────────────────────────────────────────────

// Atomically serialize the in-memory store to disk.
// Writes to a temp file first, then renames — on POSIX this is atomic,
// so a crash mid-write cannot leave a partial/corrupt queries.json.
// Async to avoid blocking the event loop during the JSON stringify + I/O.
async function flush(): Promise<void> {
  const payload: QueryStore = {
    version: 1,
    updatedAt: new Date().toISOString(),
    // JSON.stringify captures the full store state synchronously here,
    // before any await yields control — consistent snapshot guaranteed.
    queries: Array.from(store.values()),
  };
  const json = JSON.stringify(payload, null, 2);
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  await fs.promises.writeFile(TEMP_PATH, json, 'utf-8');
  await fs.promises.rename(TEMP_PATH, STORE_PATH);
}

export const jsonStore = { load, get, has, getAll, size, upsert, applyDecay, flush };
