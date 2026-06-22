import { Router } from 'express';
import { trending } from '../core/trending';
import { metrics }  from '../metrics';

const router = Router();

// GET /api/trending
// Returns the pre-computed leaderboard. No Trie, no jsonStore, no cache.
router.get('/trending', (_req, res) => {
  const start = Date.now();

  const top       = trending.getTop(10);
  const updatedAt = trending.getUpdatedAt();

  const latencyMs = Date.now() - start;
  metrics.recordLatency(latencyMs);

  res.setHeader('X-Latency-Ms', String(latencyMs));
  return res.json({ trending: top, updatedAt });
});

export default router;
