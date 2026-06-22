import { Router } from 'express';
import { cacheLayer } from '../core/cacheLayer';
import { metrics }    from '../metrics';

const router = Router();

// GET /api/cache/debug?prefix=<prefix>
router.get('/cache/debug', async (req, res) => {
  const start = Date.now();

  if (req.query.prefix === undefined) {
    return res.status(400).json({ error: 'Missing required query parameter: prefix' });
  }

  const rawPrefix        = req.query.prefix as string;
  const normalizedPrefix = rawPrefix.trim().toLowerCase();

  const debugInfo = await cacheLayer.getDebugInfo(normalizedPrefix);

  const latencyMs = Date.now() - start;
  metrics.recordLatency(latencyMs);

  res.setHeader('X-Latency-Ms', String(latencyMs));
  return res.json({
    prefix:           rawPrefix,
    normalizedPrefix,
    hash:             debugInfo.hashValue,
    nodeId:           debugInfo.nodeId,
    cacheHit:         debugInfo.cached,
    entry:            debugInfo.entry,
    allNodes:         debugInfo.allNodes,
    metrics:          metrics.summary(),
  });
});

export default router;
