import type { MetricsSummary } from './types';

// ── Counters ──────────────────────────────────────────────────────────────────

let cacheHits   = 0;
let cacheMisses = 0;
let dbReads     = 0; // Trie queries (every cache miss that falls through to the Trie)
let dbWrites    = 0; // batch flush cycles that successfully write to queries.json

// ── Latency samples ───────────────────────────────────────────────────────────
//
// A rolling window of the last MAX_SAMPLES request durations in milliseconds.
// When the window is full the oldest sample is evicted before the new one is
// added, so the average always reflects recent performance rather than being
// diluted by measurements taken at startup.
//
// shift() on a 100-element array is imperceptible — chosen for readability
// over a circular-buffer implementation.

const MAX_SAMPLES   = 100;
const latencySamples: number[] = [];

// ── Recording functions ───────────────────────────────────────────────────────
//
// Called from route handlers, not from cacheLayer or trie directly.
// Keeping metrics recording in the route layer means each module stays
// ignorant of how it is observed.

function recordHit(): void   { cacheHits++; }
function recordMiss(): void  { cacheMisses++; }
function recordDbRead(): void  { dbReads++; }
function recordDbWrite(): void { dbWrites++; }

function recordLatency(ms: number): void {
  if (latencySamples.length >= MAX_SAMPLES) {
    latencySamples.shift(); // evict oldest
  }
  latencySamples.push(ms);
}

// ── Summary ───────────────────────────────────────────────────────────────────
//
// Produces a snapshot of all current counters and derived metrics.
// totalRequests is the number of cache-eligible /suggest calls, which is the
// only meaningful denominator for hit rate.

function summary(): MetricsSummary {
  const total = cacheHits + cacheMisses;

  const hitRate = total === 0
    ? '0.0%'
    : `${((cacheHits / total) * 100).toFixed(1)}%`;

  const avgLatencyMs = latencySamples.length === 0
    ? 0
    : Math.round(
        (latencySamples.reduce((sum, ms) => sum + ms, 0) / latencySamples.length) * 10,
      ) / 10;

  const p95LatencyMs = (() => {
    if (latencySamples.length === 0) return 0;
    const sorted = [...latencySamples].sort((a, b) => a - b);
    const idx = Math.ceil(sorted.length * 0.95) - 1;
    return sorted[Math.max(0, idx)];
  })();

  return {
    cacheHits,
    cacheMisses,
    hitRate,
    dbReads,
    dbWrites,
    avgLatencyMs,
    p95LatencyMs,
    totalRequests: total,
  };
}

export const metrics = {
  recordHit,
  recordMiss,
  recordDbRead,
  recordDbWrite,
  recordLatency,
  summary,
};
