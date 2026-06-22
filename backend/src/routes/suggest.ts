import { Router } from 'express';
import { cacheLayer } from '../core/cacheLayer';
import { trie }       from '../core/trie';
import { jsonStore }  from '../store/jsonStore';
import { metrics }    from '../metrics';
import type { Suggestion } from '../types';

const router = Router();
const SUGGESTION_LIMIT = 10;

function scorer(query: string): number {
  const record = jsonStore.get(query);
  return record ? 0.7 * record.count + 0.3 * record.recentCount : 0;
}

// GET /api/suggest?q=<prefix>
router.get('/suggest', async (req, res) => {
  const start = Date.now();

  if (req.query.q === undefined) {
    return res.status(400).json({ error: 'Missing required query parameter: q' });
  }

  const prefix = (req.query.q as string).trim().toLowerCase();

  if (!prefix) {
    return res.json({ suggestions: [] });
  }

  // ── Cache check ─────────────────────────────────────────────────────────────

  let suggestions: Suggestion[];
  let cacheHit: boolean;

  let cached: Suggestion[] | null = null;
  try {
    cached = await cacheLayer.get(prefix);
  } catch {
    // Redis unavailable — fall through to Trie
  }

  if (cached !== null) {
    suggestions = cached;
    cacheHit    = true;
    metrics.recordHit();
  } else {
    cacheHit = false;
    metrics.recordMiss();
    metrics.recordDbRead();

    const matched = trie.search(prefix, SUGGESTION_LIMIT, scorer);

    suggestions = matched.map(query => {
      const record = jsonStore.get(query)!;
      return {
        query,
        score:       Math.round((0.7 * record.count + 0.3 * record.recentCount) * 100) / 100,
        count:       record.count,
        recentCount: record.recentCount,
      };
    });

    try {
      await cacheLayer.set(prefix, suggestions);
    } catch {
      // Redis unavailable — serve result without caching
    }
  }

  // ── Response ────────────────────────────────────────────────────────────────

  const latencyMs = Date.now() - start;
  metrics.recordLatency(latencyMs);

  res.setHeader('X-Cache',      cacheHit ? 'HIT' : 'MISS');
  res.setHeader('X-Latency-Ms', String(latencyMs));
  res.setHeader('X-Node-Id',    cacheLayer.getNodeForKey(prefix));

  return res.json({ suggestions });
});

export default router;
