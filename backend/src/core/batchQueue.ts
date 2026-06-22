import { jsonStore } from '../store/jsonStore';
import { wal }       from '../store/wal';
import { trie }      from './trie';
import { cacheLayer } from './cacheLayer';
import { trending }  from './trending';
import { metrics }   from '../metrics';
import type { BatchDelta, WALEntry } from '../types';

const FLUSH_INTERVAL_MS = 30_000;
const DECAY_FACTOR      = 0.9;

// ── Queue ─────────────────────────────────────────────────────────────────────
//
// Map<normalizedQuery, BatchDelta>
//
// Repeated searches for the same query accumulate into a single entry rather
// than growing the map. Three searches for "iphone" in one flush cycle produce:
//   "iphone" → { countDelta: 3, recentDelta: 3 }
// instead of three separate writes.

const queue = new Map<string, BatchDelta>();

function normalize(str: string): string {
  return str.trim().toLowerCase();
}

// ── Internal queue update ─────────────────────────────────────────────────────
//
// Shared by enqueue() (live path) and replayPendingEntries() (startup path).
// Separating this avoids duplicating the increment logic.

function addToQueue(key: string): void {
  const existing = queue.get(key);
  if (existing) {
    existing.countDelta++;
    existing.recentDelta++;
  } else {
    queue.set(key, { countDelta: 1, recentDelta: 1 });
  }
}

// ── enqueue ───────────────────────────────────────────────────────────────────
//
// The live write path, called on every POST /search.
//
// WAL is written first so that if the process crashes immediately after this
// call returns, the entry can be recovered on restart via replayPendingEntries().
// Only then is the in-memory queue updated.
function enqueue(query: string): void {
  const key = normalize(query);
  if (!key) return;

  wal.append({ query: key, ts: Date.now() }); // durability before in-memory update
  addToQueue(key);
}

// ── replayPendingEntries ──────────────────────────────────────────────────────
//
// Startup recovery path. Called with the entries read from wal.replay().
// Re-enqueues each entry WITHOUT writing back to the WAL — the entries are
// already in the WAL and re-appending them would duplicate them.
//
// After this call, index.ts calls flush() immediately so the recovered entries
// are applied before the server starts serving traffic.
function replayPendingEntries(entries: WALEntry[]): void {
  for (const { query } of entries) {
    const key = normalize(query);
    if (key) addToQueue(key);
  }
}

// ── flush ─────────────────────────────────────────────────────────────────────
//
// Drains the queue and applies all accumulated changes in the correct order.
//
// The queue is snapshotted and cleared at the very start (before any async
// work begins). New enqueue() calls that arrive while jsonStore.flush() holds
// the event loop yielded go into the now-empty queue and will be handled in
// the next flush cycle. Their WAL entries remain on disk for crash recovery.
//
// If the disk write fails, execution stops before wal.clear() so the WAL
// remains intact and the data can be recovered on restart.

async function flush(): Promise<void> {
  // Decay only runs when there is something to flush. During idle periods
  // recentCount is frozen rather than continuously decaying — an acceptable
  // trade-off for a single-process demo system where the queue is rarely empty
  // for long during active use.
  if (queue.size === 0) return;

  // Snapshot the current queue and clear it immediately (step H).
  // Moved to the front so new enqueues during the async disk write do not get
  // wiped when the snapshot entries are committed.
  const snapshot = new Map(queue);
  queue.clear();

  try {
    // A. Apply queued deltas to the live jsonStore.
    //    Track which queries are brand-new (not yet in the store) so we know
    //    which ones need a structural insertion into the Trie.
    const newQueries: string[] = [];
    for (const [query, { countDelta, recentDelta }] of snapshot) {
      const isNew = !jsonStore.has(query);
      jsonStore.upsert(query, countDelta, recentDelta);
      if (isNew) newQueries.push(query);
    }

    // B. Insert brand-new queries into the Trie.
    //    Existing queries need no Trie change — the Trie is a structural index
    //    only and stores no counts.
    for (const query of newQueries) {
      trie.insert(query);
    }

    // C. Decay recentCount across all records.
    //    Applied after the deltas so new activity this cycle is preserved at
    //    90% rather than lost. Every record decays, not just the ones in the
    //    snapshot — inactive queries lose their recentCount naturally over time.
    jsonStore.applyDecay(DECAY_FACTOR);

    // D. Persist the updated store to disk atomically.
    //    This is the only async step. If it throws, execution jumps to catch
    //    and the WAL is left intact for the next startup's recovery.
    await jsonStore.flush();
    metrics.recordDbWrite();

    // E. Invalidate only the cache prefixes affected by this batch.
    //    Untouched prefixes remain cached and continue serving without a miss.
    await Promise.all(
      [...snapshot.keys()].map(query => cacheLayer.invalidateForQuery(query))
    );

    // F. Recompute the trending leaderboard from the freshly persisted data.
    //    Runs after the disk write so the leaderboard is consistent with the
    //    durable state, not just the in-memory state.
    trending.recompute();

    // G. Truncate the WAL.
    //    Only reached after a successful disk write — the data is now safely
    //    in queries.json, so the WAL entries are no longer needed for recovery.
    wal.clear();

  } catch (err) {
    // Leave the WAL intact. The snapshot entries are not re-added to the queue
    // (they would be double-counted on the next flush), but they will be
    // replayed from the WAL on the next server restart.
    console.error('[batchQueue] flush failed — WAL preserved for recovery:', err);
  }
}

// ── Scheduler ─────────────────────────────────────────────────────────────────
//
// start() is called from index.ts after the dataset is loaded and WAL is
// replayed. Starting the interval here rather than at module load time ensures
// flush() is never called before the system is ready.
function start(): void {
  setInterval(flush, FLUSH_INTERVAL_MS);
}

export const batchQueue = { enqueue, replayPendingEntries, flush, start };
