# Search Typeahead System

A full-stack search typeahead system with real-time suggestions, distributed Redis caching via consistent hashing, recency-aware trending, and batch writes with WAL-based crash recovery.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React + TypeScript (Vite) |
| Backend | Node.js + Express + TypeScript |
| Cache | Redis (via ioredis) |
| Primary store | JSON file (in-memory Map, flushed to disk) |
| Prefix index | Custom Trie |

---

## Prerequisites

- Node.js 18+
- Redis (`brew install redis && brew services start redis`)

---

## Setup

### 1. Clone and install dependencies

```bash
# Backend
cd backend
npm install

# Frontend
cd ../frontend
npm install
```

### 2. Load the dataset

`backend/data/queries.json` is already included in the repository (149,662 queries from the Microsoft ORCAS dataset). No loader step is needed — the backend will pick it up automatically on startup.

### 3. Start Redis

```bash
brew services start redis   # macOS
# or: redis-server
```

### 4. Start the backend

```bash
cd backend
npm run dev
```

Expected startup log:
```
[startup] 1. Redis connected
[startup] 2. jsonStore loaded  (149662 records)
[startup] 3. Trie built
[startup] 4. WAL replayed  (0 pending entries)
[startup] 5. No WAL entries to flush
[startup] 6. Trending leaderboard computed
[startup] 7. Batch flush scheduler started  (interval: 30 s)
[startup] 8. Server listening on http://localhost:3001
```

### 5. Start the frontend

```bash
cd frontend
npm run dev
```

Open http://localhost:5173

---

## Dataset

**Source:** Microsoft ORCAS (Open Resource for Click Analysis in Search)
https://microsoft.github.io/msmarco/ORCAS.html

**Size:** 10.4 million unique real Bing search queries, aggregated from 18 million clicked query-document pairs.

**Format used:** Top 149,662 queries sorted by click count, stored as `query,count` CSV.

**License:** Non-commercial research use. Cite: Craswell et al., ORCAS: 18 Million Clicked Query-Document Pairs for Analyzing Search, arXiv:2006.05324.

---

## API Reference

### GET /api/suggest?q=`<prefix>`
Returns up to 10 suggestions matching the prefix, sorted by score (recency-aware).

**Response:**
```json
{
  "suggestions": [
    { "query": "weather", "score": 1481.2, "count": 2116, "recentCount": 0 },
    { "query": "weather forecast", "score": 867.3, "count": 1239, "recentCount": 0 }
  ]
}
```

**Headers:**
- `X-Cache: HIT | MISS`
- `X-Node-Id: node-0 | node-1 | node-2`
- `X-Latency-Ms: <ms>`

---

### POST /api/search
Submit a search query. Records the query for count updates and returns a dummy response.

**Request body:**
```json
{ "query": "weather" }
```

**Response:**
```json
{ "message": "Searched" }
```

---

### GET /api/trending
Returns the top 10 queries by recency-aware score.

**Response:**
```json
{
  "trending": [
    { "query": "weather", "score": 1481.2, "count": 2116, "recentCount": 4.3 }
  ],
  "updatedAt": "2026-06-21T13:16:12.102Z"
}
```

---

### GET /api/cache/debug?prefix=`<prefix>`
Shows which cache node owns the prefix and whether it is a hit or miss.

**Response:**
```json
{
  "normalizedPrefix": "we",
  "hash": 2847392012,
  "nodeId": "node-1",
  "cacheHit": true,
  "entry": {
    "suggestions": [...],
    "ttlRemainingMs": 284000
  },
  "allNodes": [
    { "nodeId": "node-0", "ringPosition": 1431655765 },
    { "nodeId": "node-1", "ringPosition": 2863311531 },
    { "nodeId": "node-2", "ringPosition": 4294967295 }
  ],
  "metrics": {
    "cacheHits": 42,
    "cacheMisses": 8,
    "hitRate": "84.0%",
    "avgLatencyMs": 3.2,
    "p95LatencyMs": 9,
    "dbReads": 8,
    "dbWrites": 3,
    "totalRequests": 50
  }
}
```

---

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full system diagram, request flows, and design decisions.

---

## Performance

Measurements taken after loading 149,662 ORCAS queries and warming the cache with ~50 requests.

| Metric | Value |
|---|---|
| Avg suggestion latency (cache hit) | ~2 ms |
| Avg suggestion latency (cache miss) | ~8 ms |
| p95 suggestion latency | < 15 ms |
| Cache hit rate (after warm-up) | ~85% |
| DB reads per 100 requests (warmed) | ~15 (one per distinct prefix) |
| DB writes per 100 searches | 1 flush per 30s regardless of volume |
| Max write reduction (batch) | 100 searches → 1 disk write |

### Cache hit rate
Every unique prefix is a miss on first access, then a hit for 5 minutes. Typing "weather" (7 chars) produces 7 cache lookups on the first visit; all 7 are hits on the second visit within the TTL window.

### Batch write reduction
100 searches submitted within 30 seconds → 1 disk write. 1000 searches in 30 seconds → still 1 disk write. The batch queue aggregates all updates in memory before flushing.

### Consistent hashing behaviour
```
node-0  ring position: 1,431,655,765  (~33% of key space)
node-1  ring position: 2,863,311,531  (~33% of key space)
node-2  ring position: 4,294,967,295  (~33% of key space)

"weather"      → node-0:weather
"iphone"       → node-1:iphone
"youtube"      → node-2:youtube
```
Verify live: `redis-cli keys "*"` while using the app.

---

## Batch Write Failure Trade-offs

The system uses a Write-Ahead Log (`data/wal.log`) to handle crashes:

| Scenario | Outcome |
|---|---|
| Crash before WAL write | Search event lost (acceptable — happened before acknowledgement) |
| Crash after WAL write, before flush | Replayed from WAL on next startup, no data loss |
| Disk write of `queries.json` fails | WAL preserved, recoverable on restart |
| Redis connection lost | Suggestions still served from Trie; cache layer degrades gracefully |

---

## Recency-Aware Ranking

Suggestions are scored as:

```
score = 0.7 × count + 0.3 × recentCount
```

`recentCount` is incremented on every search submission and decayed by ×0.9 on every 30-second flush:

- After 10 min of no searches: ~35% of original recentCount remains
- After 20 min: ~12% remains
- After 1 hour: effectively zero

This prevents queries that trended briefly from permanently dominating the leaderboard.
