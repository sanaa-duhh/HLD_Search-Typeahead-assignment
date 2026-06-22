import { Router } from 'express';
import { batchQueue } from '../core/batchQueue';
import { metrics }    from '../metrics';

const router = Router();

// POST /api/search
// Body: { "query": "iphone 16" }
router.post('/search', (req, res) => {
  const start = Date.now();

  // ── Validation ──────────────────────────────────────────────────────────────

  const raw = req.body?.query;

  if (!raw || typeof raw !== 'string') {
    return res.status(400).json({ error: 'Missing required field: query' });
  }

  const query = raw.trim().toLowerCase();

  if (!query) {
    return res.status(400).json({ error: 'query must not be empty' });
  }

  // ── Write path ──────────────────────────────────────────────────────────────
  //
  // batchQueue owns the entire write path:
  //   WAL append → queue update → (periodic) flush → jsonStore → Trie → cache invalidation → trending
  //
  // This route does not touch jsonStore, the Trie, the cache, or the trending
  // leaderboard directly. All of that is handled when the batch queue flushes.

  batchQueue.enqueue(query);

  // ── Response ────────────────────────────────────────────────────────────────

  const latencyMs = Date.now() - start;
  metrics.recordLatency(latencyMs);

  res.setHeader('X-Latency-Ms', String(latencyMs));
  return res.json({ message: 'Searched' });
});

export default router;
