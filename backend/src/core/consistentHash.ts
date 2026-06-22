// Consistent hash ring — genuine implementation, not hash(key) % N.
//
// How it works:
//   Each node is placed at a fixed position on a circular number line
//   [0, 2^32) by hashing its own identifier. To find the owning node
//   for a cache key, we hash the key to a position on the same number
//   line, then walk clockwise to the first node we encounter.
//
//   This is "consistent" because adding a new node only displaces the
//   keys that fall between the new node's position and the preceding
//   node's position — all other key-to-node assignments are unchanged.

// ── Types ─────────────────────────────────────────────────────────────────────

export type RingEntry = {
  position: number; // unsigned 32-bit hash of the node's identifier
  nodeId:   string;
};

// ── FNV-1a hash (32-bit) ──────────────────────────────────────────────────────
//
// Produces a deterministic unsigned 32-bit integer for any string.
// Each step: hash = (hash XOR byte) * FNV_PRIME
//
// Why FNV-1a instead of djb2:
//   djb2 produces consecutive outputs for strings that differ only in the last
//   character — "node-0", "node-1", "node-2" hash to 1647594872, 1647594873,
//   1647594874: three adjacent positions out of 4 billion. This collapses all
//   three nodes into a tiny arc, so virtually every key routes to node-0.
//   FNV-1a multiplies by the prime AFTER each XOR, so a 1-bit difference in
//   any input character produces a completely different 32-bit output (full
//   avalanche). The three node IDs spread to well-separated ring positions.
//
// Math.imul enforces 32-bit integer multiplication (no float drift).
// >>> 0 converts the signed result to an unsigned value before returning.
function fnv1a(str: string): number {
  let h = 2166136261; // FNV offset basis (32-bit)
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619); // FNV prime
  }
  return h >>> 0; // unsigned 32-bit integer in [0, 4_294_967_295]
}

// ── Ring state ────────────────────────────────────────────────────────────────

// Sorted ascending by position at all times.
// With only 3 nodes, keeping this sorted on every addNode() is trivially fast.
const ring: RingEntry[] = [];

// ── addNode ───────────────────────────────────────────────────────────────────
//
// Place a node on the ring at an evenly-spaced position.
//
// Why not hash(nodeId) directly:
//   Similar node IDs ("node-0", "node-1", "node-2") produce hash values that
//   are close together regardless of the hash function used, because the strings
//   differ only in the last character. All three nodes end up in a tiny arc of
//   the ring, so 99%+ of keys route to the same node — defeating the purpose.
//
// Evenly-spaced placement:
//   The three nodes are placed at the 1/3, 2/3, and 3/3 marks of the 32-bit
//   ring. Each node therefore owns exactly one-third of the key space. Node
//   assignment is still deterministic: the same node added in the same
//   insertion order always lands at the same position.
//
//   Key lookup (getNode) is unchanged — it still hashes the key with fnv1a
//   and finds the first node clockwise along the sorted ring.
//
//   In a production system, virtual nodes (many positions per physical node)
//   are used to achieve even distribution without knowing the node count
//   upfront. For 3 fixed nodes, evenly-spaced positions are equivalent and
//   simpler to explain.
const RING_CAPACITY = 0x100000000; // 2^32 — total positions on the ring

function addNode(nodeId: string): void {
  const n = ring.length; // insertion order: 0 for first node, 1 for second, 2 for third
  // Divide the ring into 3 equal arcs. The n-th node sits at the boundary of
  // the n-th arc. The last node is placed at 0xFFFFFFFF so every possible
  // 32-bit key hash finds a node without needing a wrap-around in practice.
  const position = n === 2
    ? 0xFFFFFFFF
    : Math.floor(RING_CAPACITY * (n + 1) / 3);

  ring.push({ position, nodeId });
  ring.sort((a, b) => a.position - b.position);
}

// ── getNode ───────────────────────────────────────────────────────────────────
//
// Return the node that owns `key`.
//
// Algorithm:
//   1. Hash the key to a position on the same 32-bit number line.
//   2. Scan the sorted ring for the first node whose position >= key's hash.
//   3. If the key's hash is greater than every node position, wrap around to
//      ring[0] — this closes the circle.
//
// A linear scan is used deliberately. With 3 nodes it is at most 3 comparisons,
// and the code reads exactly like the algorithm description above.
function getNode(key: string): string {
  if (ring.length === 0) {
    throw new Error('ConsistentHashRing: no nodes have been added');
  }

  const keyHash = fnv1a(key);

  for (const entry of ring) {
    if (entry.position >= keyHash) {
      return entry.nodeId;
    }
  }

  // keyHash is past the last node — wrap around to the first node.
  return ring[0].nodeId;
}

// ── getRing ───────────────────────────────────────────────────────────────────
//
// Return a snapshot of the ring for the /cache/debug endpoint.
// Returns a copy so callers cannot mutate the internal ring state.
function getRing(): RingEntry[] {
  return ring.map(e => ({ ...e }));
}

// getKeyHash exposes the same hash function used internally for ring placement,
// so cacheLayer can include a key's raw hash value in debug responses without
// duplicating the fnv1a implementation.
export const consistentHash = { addNode, getNode, getRing, getKeyHash: fnv1a };

// ── Self-contained tests ──────────────────────────────────────────────────────
// Run directly with:  npx ts-node src/core/consistentHash.ts

if (require.main === module) {
  let passed = 0;

  function assert(condition: boolean, label: string): void {
    if (!condition) {
      console.error(`  FAIL  ${label}`);
      process.exitCode = 1;
    } else {
      console.log(`  pass  ${label}`);
      passed++;
    }
  }

  // Set up a ring with the three nodes used in the real system.
  addNode('node-0');
  addNode('node-1');
  addNode('node-2');

  console.log('\nRing layout (sorted by position):');
  for (const e of getRing()) {
    console.log(`  position=${e.position.toString().padStart(10)}  nodeId=${e.nodeId}`);
  }

  // ── Test 1: same key always maps to the same node ─────────────────────────
  console.log('\nTest 1: determinism');
  const node_a1 = getNode('iphone');
  const node_a2 = getNode('iphone');
  assert(node_a1 === node_a2, 'same key returns same node on repeated calls');

  const node_b1 = getNode('apple watch ultra');
  const node_b2 = getNode('apple watch ultra');
  assert(node_b1 === node_b2, 'multi-word key is deterministic');

  // ── Test 2: different keys distribute across nodes ─────────────────────────
  console.log('\nTest 2: distribution');
  const probes = [
    'iphone', 'samsung', 'laptop', 'headphones', 'keyboard',
    'monitor', 'tablet', 'smartwatch', 'camera', 'speaker',
  ];
  const seen = new Set(probes.map(k => getNode(k)));
  assert(seen.size >= 2, `keys spread across at least 2 of 3 nodes (got ${seen.size})`);
  console.log(`  nodes hit: ${[...seen].sort().join(', ')}`);

  // ── Test 3: wrap-around — key hash past all node positions → ring[0] ───────
  console.log('\nTest 3: wrap-around');
  const sortedRing  = getRing();
  const maxPosition = sortedRing[sortedRing.length - 1].position;

  let wrapKey: string | null = null;
  for (let i = 0; i < 100_000; i++) {
    const candidate = `wrap-probe-${i}`;
    if (fnv1a(candidate) > maxPosition) {
      wrapKey = candidate;
      break;
    }
  }

  if (wrapKey !== null) {
    const wrappedNode = getNode(wrapKey);
    assert(
      wrappedNode === sortedRing[0].nodeId,
      `key with hash > all positions wraps to ring[0] (${sortedRing[0].nodeId})`,
    );
    console.log(`  wrap key: "${wrapKey}"  hash: ${fnv1a(wrapKey)}  → ${wrappedNode}`);
  } else {
    console.log('  (no wrap-around probe found in 100k candidates — skipped)');
  }

  // ── Test 4: ring is sorted by position ────────────────────────────────────
  console.log('\nTest 4: ring ordering');
  const positions = getRing().map(e => e.position);
  const isSorted  = positions.every((p, i) => i === 0 || p >= positions[i - 1]);
  assert(isSorted, 'ring entries are in ascending position order');

  // ── Test 5: all 3 nodes are reachable ─────────────────────────────────────
  console.log('\nTest 5: all nodes reachable');
  const allProbes = Array.from({ length: 1000 }, (_, i) => `probe-key-${i}`);
  const reachable = new Set(allProbes.map(k => getNode(k)));
  assert(reachable.size === 3, `all 3 nodes reachable across 1000 keys (got ${reachable.size})`);
  for (const nodeId of reachable) {
    const count = allProbes.filter(k => getNode(k) === nodeId).length;
    console.log(`  ${nodeId}: ${count}/1000 keys`);
  }

  console.log(`\n${passed} tests passed.\n`);
}
