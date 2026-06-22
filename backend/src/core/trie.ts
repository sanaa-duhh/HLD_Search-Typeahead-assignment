// The Trie is a structural prefix index only.
// It stores no ranking data. count and recentCount live exclusively in jsonStore.
// The scorer callback passed to search() is how callers inject ranking logic.

interface TrieNode {
  children: Map<string, TrieNode>;
  isEnd:    boolean;
  query:    string | null; // non-null only at terminal nodes
}

function makeNode(): TrieNode {
  return { children: new Map(), isEnd: false, query: null };
}

let root: TrieNode = makeNode();

function normalize(str: string): string {
  return str.trim().toLowerCase();
}

// ── insert ────────────────────────────────────────────────────────────────────
//
// Add a query to the Trie. Creates intermediate nodes as needed.
// Normalises to lowercase so searches are always case-insensitive.
// Called at startup (via buildFrom) and when a brand-new query arrives
// through POST /search.
function insert(query: string): void {
  const key = normalize(query);
  if (!key) return;

  let node = root;
  for (const ch of key) {
    if (!node.children.has(ch)) {
      node.children.set(ch, makeNode());
    }
    node = node.children.get(ch)!;
  }
  node.isEnd = true;
  node.query = key;
}

// ── bounded DFS helpers ───────────────────────────────────────────────────────

interface Candidate {
  query: string;
  score: number;
}

// Maintain a fixed-size array of the top-`limit` candidates seen so far.
// When full, evict the lowest-scoring entry if the new score beats it.
// With limit=10, scanning 10 items to find the min is effectively O(1).
function pushCandidate(
  candidates: Candidate[],
  query: string,
  score: number,
  limit: number,
): void {
  if (candidates.length < limit) {
    candidates.push({ query, score });
    return;
  }

  // Find the weakest candidate currently held.
  let minIdx = 0;
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].score < candidates[minIdx].score) minIdx = i;
  }

  if (score > candidates[minIdx].score) {
    candidates[minIdx] = { query, score };
  }
}

// Depth-first traversal from `node`.
// Scores are computed on-the-fly via `scorer` — no score data stored in nodes.
// The candidates array stays bounded at `limit` entries throughout the traversal,
// so memory usage is O(limit) regardless of how many nodes are visited.
function dfs(
  node: TrieNode,
  candidates: Candidate[],
  limit: number,
  scorer: (query: string) => number,
): void {
  if (node.isEnd && node.query !== null) {
    pushCandidate(candidates, node.query, scorer(node.query), limit);
  }
  for (const child of node.children.values()) {
    dfs(child, candidates, limit, scorer);
  }
}

// ── search ────────────────────────────────────────────────────────────────────
//
// Return at most `limit` query strings whose stored form starts with `prefix`,
// ordered by `scorer` descending.
//
// Why bounded: a broad prefix like "a" can match tens of thousands of queries.
// Returning all of them as an array before sorting would allocate a huge
// intermediate structure. Instead we maintain a fixed-size candidates buffer
// during the DFS — the array never grows past `limit` entries.
//
// Empty prefix ("") is valid: the DFS starts from root and covers the entire
// Trie, which the trending module uses to compute a global top-N.
function search(
  prefix: string,
  limit: number,
  scorer: (query: string) => number,
): string[] {
  if (limit <= 0) return [];

  const key = normalize(prefix);

  // Walk to the node that represents the end of the prefix.
  let node = root;
  for (const ch of key) {
    if (!node.children.has(ch)) return []; // prefix not in Trie
    node = node.children.get(ch)!;
  }

  // Collect the top-limit matches from this subtree.
  const candidates: Candidate[] = [];
  dfs(node, candidates, limit, scorer);

  return candidates
    .sort((a, b) => b.score - a.score)
    .map(c => c.query);
}

// ── buildFrom ─────────────────────────────────────────────────────────────────
//
// Initialise (or re-initialise) the Trie from a list of query strings.
// Called once at startup after jsonStore.load() populates the dataset.
// Resetting root discards the old tree and lets the GC reclaim it.
function buildFrom(queries: string[]): void {
  root = makeNode();
  for (const q of queries) {
    insert(q);
  }
}

export const trie = { insert, search, buildFrom };

// ── Self-contained tests ──────────────────────────────────────────────────────
// Run directly with:  npx ts-node src/core/trie.ts
// These are not executed during normal server operation.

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

  // Fixed scorer: query string → hardcoded score (simulates jsonStore lookup)
  const scores: Record<string, number> = {
    'iphone':         100,
    'iphone 15':       85,
    'iphone charger':  60,
    'ipad':            50,
    'samsung':         70,
  };
  const scorer = (q: string) => scores[q] ?? 0;

  // ── Test 1: insert and search ─────────────────────────────────────────────
  console.log('\nTest 1: insert + search');
  buildFrom(Object.keys(scores));
  const r1 = search('iph', 10, scorer);
  assert(r1[0] === 'iphone',           'highest-scored match is first');
  assert(r1.includes('iphone 15'),     'second match present');
  assert(r1.includes('iphone charger'),'third match present');
  assert(!r1.includes('samsung'),      'non-matching query excluded');
  assert(!r1.includes('ipad'),         'non-matching query excluded');

  // ── Test 2: mixed-case input ──────────────────────────────────────────────
  console.log('\nTest 2: mixed-case input');
  const r2 = search('IPHONE', 10, scorer);
  assert(r2.length > 0,           'uppercase prefix matches');
  assert(r2[0] === 'iphone',      'result is normalised to lowercase');

  // ── Test 3: prefix not in Trie ────────────────────────────────────────────
  console.log('\nTest 3: missing prefix');
  const r3 = search('xyz', 10, scorer);
  assert(r3.length === 0, 'unknown prefix returns empty array');

  // ── Test 4: limit is respected ────────────────────────────────────────────
  console.log('\nTest 4: limit enforcement');
  const manyQueries = [
    'apple', 'application', 'apply', 'apricot', 'april',
    'applet', 'appetizer', 'appear', 'apple pie', 'appendix',
    'appreciate', 'approach',
  ];
  // Score = length so the three longest strings win
  const lengthScorer = (q: string) => q.length;
  buildFrom(manyQueries);
  const r4 = search('app', 3, lengthScorer);
  assert(r4.length === 3, 'exactly 3 results returned');
  // The three longest "app…" strings are: 'appreciate'(10), 'application'(11), 'appetizer'(9)
  assert(r4.includes('application'), 'longest match included');
  assert(r4.includes('appreciate'),  'second-longest match included');

  console.log(`\n${passed} tests passed.\n`);
}
