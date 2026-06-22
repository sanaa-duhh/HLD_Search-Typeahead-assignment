# Architecture

## System Diagram

```
┌─────────────────────────────────────────────────────────┐
│                        Browser                          │
│                                                         │
│   SearchBox (debounced 300ms)                           │
│   SuggestionsDropdown  ←──┐                             │
│   TrendingPanel            │                            │
│   CacheDebugPanel          │                            │
└────────────────┬───────────┘                            │
                 │ HTTP (via Vite proxy)                  │
                 ▼                                        │
┌─────────────────────────────────────────────────────────┐
│                   Express Server :3001                  │
│                                                         │
│  GET /api/suggest?q=        POST /api/search            │
│  GET /api/trending          GET  /api/cache/debug       │
└──────┬──────────────────────────┬───────────────────────┘
       │ cache check              │ enqueue
       ▼                         ▼
┌─────────────────┐    ┌──────────────────────────────┐
│   Redis Cache   │    │         Batch Queue          │
│                 │    │  (in-memory, 30s flush)      │
│  Consistent     │    │                              │
│  Hash Ring      │    │  WAL (wal.log) for durability│
│  (3 nodes)      │    └────────────┬─────────────────┘
│                 │                 │ flush
│  node-0:<key>   │                 ▼
│  node-1:<key>   │    ┌──────────────────────────────┐
│  node-2:<key>   │    │       JSON Store             │
│                 │◄───│  (data/queries.json)         │
│  TTL: 5 min     │    │  source of truth for counts  │
└─────────────────┘    └────────────┬─────────────────┘
       │ miss                       │
       ▼                            ▼
┌─────────────────┐    ┌──────────────────────────────┐
│   Trie Index    │    │     Trending Leaderboard     │
│  (prefix search)│    │  top-100, recomputed on flush│
└─────────────────┘    └──────────────────────────────┘
```

---

## Components

### Trie (prefix index)
Built once at startup from all query strings in the JSON store. Stores only query strings — no counts. On a cache miss, `trie.search(prefix, 10, scorer)` returns the top-10 matching queries, where `scorer` reads counts from the JSON store. The Trie is updated incrementally when new queries arrive via the batch queue.

### JSON Store (`data/queries.json`)
Flat in-memory Map of `query → { count, recentCount }`, persisted to disk on every batch flush. The single source of truth for all counts. No database is used — the file is small enough (<20 MB for 150k queries) to load fully into RAM on startup.

### Consistent Hash Ring
Three logical cache nodes (`node-0`, `node-1`, `node-2`) placed at evenly-spaced positions on a 32-bit ring using FNV-1a hashing. A prefix key is hashed to a position on the ring; the first node clockwise owns it. This means adding or removing a node only displaces keys in one arc rather than rehashing everything.

Each node maps to a Redis key namespace: `node-0:weather`, `node-1:iphone`, etc. This makes shard assignment visible in `redis-cli`.

### Redis Cache
Stores serialised suggestion arrays (JSON) with a 5-minute TTL set natively via Redis `EX`. On a batch flush, `invalidateForQuery` uses a Redis pipeline to delete all prefix substrings of every flushed query in a single round-trip (e.g. searching "iphone" invalidates `i`, `ip`, `iph`, …, `iphone`).

### Batch Queue
Every `POST /search` call writes to the WAL first (durability), then increments the in-memory queue. Every 30 seconds the queue is snapshotted, drained, and applied:
1. Counts updated in JSON store
2. New queries inserted into Trie
3. `recentCount` decayed by ×0.9 across all records
4. JSON store flushed to disk
5. Affected Redis prefixes invalidated
6. Trending leaderboard recomputed
7. WAL cleared

### WAL (`data/wal.log`)
One JSON line per search event. If the process crashes before a flush, entries are replayed from the WAL on the next startup and flushed immediately before the server opens.

### Trending Leaderboard
Top-100 entries scored by `0.7 × count + 0.3 × recentCount`. `recentCount` decays by ×0.9 on every flush (~30s), so a burst of searches loses ~65% of its recency boost after 10 minutes. The leaderboard is precomputed in memory; `GET /trending` is a O(limit) slice with no Redis or disk access.

---

## Request Flows

### Typeahead (GET /suggest)
```
User types "we"
  → debounced 300ms
  → GET /api/suggest?q=we
  → cacheLayer.get("we")
      → Redis GET node-1:we
      → HIT  → return cached suggestions   (< 2ms)
      → MISS → trie.search("we", 10)
             → score each match from JSON store
             → Redis SET node-1:we EX 300
             → return suggestions           (< 10ms)
```

### Search Submission (POST /search)
```
User submits "weather"
  → POST /api/search { query: "weather" }
  → WAL.append({ query, ts })
  → batchQueue.enqueue("weather")
  → return { message: "Searched" }          (< 1ms)

  ... up to 30s later ...
  → batchQueue.flush()
  → jsonStore.upsert("weather", +1, +1)
  → jsonStore.applyDecay(0.9)
  → jsonStore.flush() → disk
  → Redis pipeline DEL node-1:w, node-1:we, ..., node-1:weather
  → trending.recompute()
  → WAL.clear()
```

---

## Design Decisions and Trade-offs

### Why a flat JSON file instead of a real database?
For 150k records the file is ~18 MB — small enough to keep fully in RAM as a Map. All reads are O(1) with no network round-trip. Writes happen in batch every 30s rather than per-request. A real database (PostgreSQL, DynamoDB) would add network latency to every read and require connection pooling.

**Trade-off:** No concurrent multi-process writes. Acceptable for a single-server demo.

### Why a Trie instead of a database prefix query?
A Trie `search(prefix, 10)` traverses at most `prefix.length + 10` nodes — effectively O(1) for short prefixes. A SQL `LIKE 'prefix%'` scans an index range that grows with dataset size.

**Trade-off:** The Trie is held entirely in RAM (~60 MB for 150k queries). Memory usage scales linearly with dataset size.

### Why consistent hashing with 3 nodes?
Consistent hashing means adding or removing a cache node only displaces ~1/N of keys instead of all keys. With 3 nodes each key is stored in exactly one node, reducing memory usage vs. replication.

**Trade-off:** Losing one node loses its cached entries (cold cache for that shard), but the Trie fallback serves them correctly within one request.

### Why exponential decay for recency?
Multiplying `recentCount` by 0.9 on each flush gives a natural half-life of ~6.5 flushes (~3 minutes). A query that was trending an hour ago has essentially zero recency boost without any explicit bookkeeping, TTL management, or time-window queries.

**Trade-off:** Recency is approximate — the decay rate depends on flush frequency, not wall-clock time. During idle periods no flush fires, so `recentCount` is frozen rather than continuing to decay.

### Batch write failure trade-off
If the process crashes after the WAL is written but before `queries.json` is updated, the WAL entries are replayed on the next startup and reapplied. The maximum data loss is one flush interval (30s) of count increments — the queries are recorded durably, just not yet reflected in the ranked suggestions.

If the disk write of `queries.json` fails, the WAL is left intact (the code path to `wal.clear()` is never reached), so recovery is still possible.
