import { jsonStore } from '../store/jsonStore';
import type { Suggestion } from '../types';

// How many entries to retain after each recompute.
// Keeping 100 means getTop(10) always has a deep enough pool, and the overhead
// of sorting 100k records down to 100 is negligible compared to the 30-second
// flush interval that triggers recompute().
const LEADERBOARD_SIZE = 100;

// In-memory leaderboard — recomputed after each batch flush, served directly
// on every GET /trending request.
let leaderboard: Suggestion[] = [];
let lastRecomputedAt          = '';

// ── Score formula ─────────────────────────────────────────────────────────────
//
// 0.7 weight on total count  → long-term popularity dominates
// 0.3 weight on recentCount  → recent searches provide a boost, not a takeover
//
// recentCount decays by × 0.9 on every flush, so a burst of searches loses
// its boost naturally over time without any extra logic here.
function computeScore(count: number, recentCount: number): number {
  return Math.round((0.7 * count + 0.3 * recentCount) * 100) / 100;
}

// ── recompute ─────────────────────────────────────────────────────────────────
//
// Read every record from jsonStore, score it, sort descending, and keep the
// top LEADERBOARD_SIZE entries.
//
// Called by batchQueue.flush() after counts and recentCounts have been updated
// and decayed in jsonStore, so the leaderboard always reflects the freshest
// persisted data.
//
// Not called on every /trending request — getTop() serves the cached result.
function recompute(): void {
  leaderboard = jsonStore
    .getAll()
    .map(r => ({
      query:       r.query,
      score:       computeScore(r.count, r.recentCount),
      count:       r.count,
      recentCount: r.recentCount,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, LEADERBOARD_SIZE);

  lastRecomputedAt = new Date().toISOString();
}

// ── getTop ────────────────────────────────────────────────────────────────────
//
// Return the first `limit` entries from the cached leaderboard.
// O(limit) slice — no sorting, no jsonStore access, no computation.
// The leaderboard is already sorted; callers just choose how many they want.
function getTop(limit: number): Suggestion[] {
  return leaderboard.slice(0, limit);
}

// ISO timestamp of the last successful recompute.
// Included in /trending responses so the frontend can show how fresh the data is.
function getUpdatedAt(): string {
  return lastRecomputedAt;
}

export const trending = { recompute, getTop, getUpdatedAt };
