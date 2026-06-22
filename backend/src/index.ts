import express from 'express';

import { redis }      from './core/redisClient';
import { jsonStore }  from './store/jsonStore';
import { wal }        from './store/wal';
import { trie }       from './core/trie';
import { batchQueue } from './core/batchQueue';
import { trending }   from './core/trending';

import suggestRouter    from './routes/suggest';
import searchRouter     from './routes/search';
import trendingRouter   from './routes/trending';
import cacheDebugRouter from './routes/cacheDebug';

const PORT = 3001;

// ── Express setup ─────────────────────────────────────────────────────────────

const app = express();

app.use(express.json());

// Allow requests from the Vite dev server.
// In development all frontend requests are proxied through Vite, so this header
// is mainly useful for direct API testing (curl, Postman, etc.).
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (_req.method === 'OPTIONS') { res.sendStatus(204); return; }
  next();
});

// All API routes are mounted under /api so the Vite proxy can forward them
// without a path rewrite:
//   frontend: fetch('/api/suggest?q=ip')
//   Vite:     proxy → http://localhost:3001/api/suggest?q=ip
app.use('/api', suggestRouter);
app.use('/api', searchRouter);
app.use('/api', trendingRouter);
app.use('/api', cacheDebugRouter);

// Global error handler — catches anything thrown inside route handlers.
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error('[error]', message);
  res.status(500).json({ error: 'Internal server error' });
});

// ── Startup ───────────────────────────────────────────────────────────────────
//
// Every step is explicit and ordered. The server does not begin accepting
// requests until all seven steps complete successfully.

async function main(): Promise<void> {

  // 1. Connect to Redis.
  await redis.connect();
  console.log(`[startup] 1. Redis connected`);

  // 2. Load the persistent query store into memory.
  jsonStore.load();
  console.log(`[startup] 2. jsonStore loaded  (${jsonStore.size()} records)`);

  // 3. Build the Trie prefix index from the loaded records.
  trie.buildFrom(jsonStore.getAll().map(r => r.query));
  console.log(`[startup] 3. Trie built`);

  // 4. Replay any WAL entries written since the last successful flush.
  const walEntries = wal.replay();
  batchQueue.replayPendingEntries(walEntries);
  console.log(`[startup] 4. WAL replayed  (${walEntries.length} pending entries)`);

  // 5. Flush replayed entries immediately.
  if (walEntries.length > 0) {
    await batchQueue.flush();
    console.log(`[startup] 5. Replayed entries flushed`);
  } else {
    console.log(`[startup] 5. No WAL entries to flush`);
  }

  // 6. Seed the trending leaderboard.
  trending.recompute();
  console.log(`[startup] 6. Trending leaderboard computed`);

  // 7. Start the 30-second batch flush scheduler.
  batchQueue.start();
  console.log(`[startup] 7. Batch flush scheduler started  (interval: 30 s)`);

  // 8. Begin accepting HTTP requests.
  app.listen(PORT, () => {
    console.log(`[startup] 8. Server listening on http://localhost:${PORT}`);
    console.log(`           Routes: /api/suggest  /api/search  /api/trending  /api/cache/debug`);
  });
}

main().catch(err => {
  console.error('[startup] Fatal error:', err);
  process.exit(1);
});
