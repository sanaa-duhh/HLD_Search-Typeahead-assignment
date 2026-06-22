import type { SuggestResult, SearchResult, TrendingResult, CacheDebugResult } from '../types';

// All endpoints are relative so the Vite proxy transparently forwards them
// to http://localhost:3001. No base URL needed.

// ── /api/suggest ─────────────────────────────────────────────────────────────

export async function getSuggestions(
  prefix: string,
  signal?: AbortSignal,
): Promise<SuggestResult> {
  const res = await fetch(
    `/api/suggest?q=${encodeURIComponent(prefix)}`,
    { signal },
  );

  if (!res.ok) throw new Error(`suggest: ${res.status}`);

  const data = await res.json() as { suggestions: SuggestResult['suggestions'] };

  return {
    suggestions: data.suggestions,
    cacheHit:   res.headers.get('X-Cache') === 'HIT',
    nodeId:     res.headers.get('X-Node-Id')  ?? '',
    latencyMs:  Number(res.headers.get('X-Latency-Ms') ?? 0),
  };
}

// ── /api/search ───────────────────────────────────────────────────────────────

export async function postSearch(query: string): Promise<SearchResult> {
  const res = await fetch('/api/search', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ query }),
  });

  if (!res.ok) {
    const err = await res.json() as { error: string };
    throw new Error(err.error ?? `search: ${res.status}`);
  }

  const data = await res.json() as { message: string };

  return {
    message:   data.message,
    query,
    latencyMs: Number(res.headers.get('X-Latency-Ms') ?? 0),
  };
}

// ── /api/trending ─────────────────────────────────────────────────────────────

export async function getTrending(): Promise<TrendingResult> {
  const res = await fetch('/api/trending');

  if (!res.ok) throw new Error(`trending: ${res.status}`);

  const data = await res.json() as { trending: TrendingResult['trending']; updatedAt: string };

  return {
    trending:  data.trending,
    updatedAt: data.updatedAt,
    latencyMs: Number(res.headers.get('X-Latency-Ms') ?? 0),
  };
}

// ── /api/cache/debug ──────────────────────────────────────────────────────────

export async function getCacheDebug(prefix: string): Promise<CacheDebugResult> {
  const res = await fetch(`/api/cache/debug?prefix=${encodeURIComponent(prefix)}`);
  if (!res.ok) throw new Error(`cache/debug: ${res.status}`);
  return res.json() as Promise<CacheDebugResult>;
}
