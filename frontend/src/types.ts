// ── Backend response shapes ───────────────────────────────────────────────────

export interface Suggestion {
  query:       string;
  score:       number;
  count:       number;
  recentCount: number;
}

export interface SuggestResult {
  suggestions: Suggestion[];
  // Extracted from response headers
  cacheHit:   boolean;
  nodeId:     string;
  latencyMs:  number;
}

export interface SearchResult {
  message:   string;   // "Searched"
  query:     string;
  latencyMs: number;
}

export interface TrendingResult {
  trending:   Suggestion[];
  updatedAt:  string;
  latencyMs:  number;
}

// ── /api/cache/debug ──────────────────────────────────────────────────────────

export interface CacheNodeInfo {
  nodeId:       string;
  size:         number;  // entries in the node's Map (may include expired)
  ringPosition: number;  // unsigned 32-bit position on the hash ring
}

export interface CacheEntryInfo {
  suggestions:    Suggestion[];
  expiresAt:      number;  // Unix ms
  ttlRemainingMs: number;
}

export interface CacheMetrics {
  cacheHits:    number;
  cacheMisses:  number;
  hitRate:      string;
  dbReads:      number;
  dbWrites:     number;
  avgLatencyMs: number;
  totalRequests: number;
}

export interface CacheDebugResult {
  prefix:           string;
  normalizedPrefix: string;
  hash:             number;
  nodeId:           string;
  cacheHit:         boolean;
  entry:            CacheEntryInfo | null;
  allNodes:         CacheNodeInfo[];
  metrics:          CacheMetrics;
}
