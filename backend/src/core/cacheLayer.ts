import { consistentHash } from './consistentHash';
import { redis }           from './redisClient';
import type { Suggestion } from '../types';

const CACHE_TTL_S = 5 * 60; // 5 minutes, in seconds (Redis EX takes seconds)

// Three logical cache nodes registered on the hash ring.
// The consistent hash ring routes each prefix to one of these node IDs.
// In Redis, the node ID becomes a key namespace prefix:
//   "node-0:weather" lives on the same logical shard as all other node-0 keys.
const NODE_IDS = ['node-0', 'node-1', 'node-2'] as const;
type NodeId = (typeof NODE_IDS)[number];

for (const id of NODE_IDS) {
  consistentHash.addNode(id);
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function resolveNodeId(prefix: string): NodeId {
  return consistentHash.getNode(prefix) as NodeId;
}

// Redis key format: "<nodeId>:<prefix>"
// The node prefix keeps keys namespaced per logical shard, mirroring the
// in-memory consistent-hash design and making shard assignment visible in redis-cli.
function redisKey(prefix: string): string {
  return `${resolveNodeId(prefix)}:${prefix}`;
}

// ── Public API ────────────────────────────────────────────────────────────────

async function get(prefix: string): Promise<Suggestion[] | null> {
  const raw = await redis.get(redisKey(prefix));
  if (!raw) return null;
  return JSON.parse(raw) as Suggestion[];
}

async function set(prefix: string, suggestions: Suggestion[]): Promise<void> {
  await redis.set(redisKey(prefix), JSON.stringify(suggestions), 'EX', CACHE_TTL_S);
}

async function invalidate(prefix: string): Promise<void> {
  await redis.del(redisKey(prefix));
}

async function invalidateForQuery(query: string): Promise<void> {
  const key = query.trim().toLowerCase();
  const pipeline = redis.pipeline();
  for (let i = 1; i <= key.length; i++) {
    const prefix = key.slice(0, i);
    pipeline.del(redisKey(prefix));
  }
  await pipeline.exec();
}

function getNodeForKey(prefix: string): string {
  return consistentHash.getNode(prefix);
}

// ── Debug info ────────────────────────────────────────────────────────────────

export interface NodeInfo {
  nodeId:       string;
  ringPosition: number;
}

export interface DebugEntry {
  suggestions:    Suggestion[];
  ttlRemainingMs: number;
}

export interface DebugInfo {
  prefix:    string;
  nodeId:    string;
  hashValue: number;
  cached:    boolean;
  entry:     DebugEntry | null;
  allNodes:  NodeInfo[];
}

async function getDebugInfo(prefix: string): Promise<DebugInfo> {
  const nodeId = resolveNodeId(prefix);
  const key    = redisKey(prefix);

  const [raw, ttlSeconds] = await Promise.all([
    redis.get(key),
    redis.ttl(key),
  ]);

  const cached = raw !== null && ttlSeconds > 0;

  return {
    prefix,
    nodeId,
    hashValue: consistentHash.getKeyHash(prefix),
    cached,
    entry: cached
      ? {
          suggestions:    JSON.parse(raw!) as Suggestion[],
          ttlRemainingMs: ttlSeconds * 1000,
        }
      : null,
    allNodes: NODE_IDS.map(id => ({
      nodeId:       id,
      ringPosition: consistentHash.getRing().find(e => e.nodeId === id)!.position,
    })),
  };
}

export const cacheLayer = { get, set, invalidate, invalidateForQuery, getNodeForKey, getDebugInfo };
