// ── Persistent record stored in queries.json and the live jsonStore Map ──────
export interface QueryRecord {
  query: string;
  count: number;
  recentCount: number;
}

// ── Top-level schema of data/queries.json ────────────────────────────────────
export interface QueryStore {
  version: number;
  updatedAt: string;
  queries: QueryRecord[];
}

// ── A scored suggestion returned to the client ───────────────────────────────
export interface Suggestion {
  query: string;
  score: number;
  count: number;
  recentCount: number;
}

// ── One entry in a CacheNode's Map ───────────────────────────────────────────
export interface CacheEntry {
  suggestions: Suggestion[];
  expiresAt: number; // Unix ms
}

// ── Accumulated delta for one query in the batch queue ───────────────────────
export interface BatchDelta {
  countDelta: number;
  recentDelta: number;
}

// ── One line written to wal.log ───────────────────────────────────────────────
export interface WALEntry {
  query: string;
  ts: number; // Unix ms
}

// ── Payload returned by GET /cache/debug ─────────────────────────────────────
export interface CacheDebugResponse {
  prefix: string;
  nodeId: string;
  hashValue: number;
  cached: boolean;
  entry: CacheEntry | null;
  allNodes: Record<string, { size: number }>;
  metrics: MetricsSummary;
}

// ── Snapshot returned by metrics.summary() ───────────────────────────────────
export interface MetricsSummary {
  cacheHits: number;
  cacheMisses: number;
  hitRate: string;
  dbReads: number;
  dbWrites: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalRequests: number;
}
