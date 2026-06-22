import { useState } from 'react';
import * as api from '../services/api';
import type { CacheDebugResult } from '../types';

// Read-only panel. The user types a prefix, clicks Lookup (or presses Enter),
// and the full /api/cache/debug response is displayed in labelled sections.
export function CacheDebugPanel() {
  const [prefix,  setPrefix]  = useState('');
  const [result,  setResult]  = useState<CacheDebugResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState<string | null>(null);

  const handleLookup = async () => {
    const trimmed = prefix.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCacheDebug(trimmed);
      setResult(data);
    } catch (err) {
      setError((err as Error).message);
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') handleLookup();
  };

  return (
    <section style={styles.panel}>
      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <h2 style={styles.title}>Cache Debug</h2>

      {/* ── Input row ───────────────────────────────────────────────────────── */}
      <div style={styles.inputRow}>
        <input
          className="search-input"
          style={styles.input}
          value={prefix}
          onChange={e => setPrefix(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Enter prefix to inspect…"
          autoComplete="off"
          spellCheck={false}
        />
        <button
          className="search-btn"
          style={styles.lookupBtn}
          onClick={handleLookup}
          disabled={loading}
        >
          {loading ? 'Looking up…' : 'Lookup'}
        </button>
      </div>

      {error  && <p style={styles.error}>Error: {error}</p>}

      {result && (
        <div style={styles.results}>

          {/* ── Prefix & routing ─────────────────────────────────────────── */}
          <div style={styles.section}>
            <h3 style={styles.sectionTitle}>Routing</h3>
            <table style={styles.table}>
              <tbody>
                <Row label="Input prefix"      value={result.prefix} />
                <Row label="Normalized"        value={result.normalizedPrefix} />
                <Row label="Hash (FNV-1a)"     value={result.hash.toLocaleString()} mono />
                <Row label="Owning node"       value={result.nodeId} highlight />
                <Row label="Cached"            value={result.cacheHit ? 'YES' : 'NO'}
                          valueStyle={{ color: result.cacheHit ? '#2e7d32' : '#c62828', fontWeight: 600 }} />
              </tbody>
            </table>
          </div>

          {/* ── Ring layout ──────────────────────────────────────────────── */}
          <div style={styles.section}>
            <h3 style={styles.sectionTitle}>Ring Layout</h3>
            <p style={styles.hint}>
              Key hash {result.hash.toLocaleString()} → first ring position ≥ hash → {result.nodeId}
            </p>
            <table style={{ ...styles.table, width: '100%' }}>
              <thead>
                <tr>
                  <Th>Node</Th>
                  <Th>Ring position</Th>
                  <Th>Keys cached</Th>
                  <Th>Owns prefix?</Th>
                </tr>
              </thead>
              <tbody>
                {result.allNodes.map(node => {
                  const isOwner = node.nodeId === result.nodeId;
                  return (
                    <tr
                      key={node.nodeId}
                      style={isOwner ? styles.ownerRow : undefined}
                    >
                      <Td mono>{node.nodeId}</Td>
                      <Td mono>{node.ringPosition.toLocaleString()}</Td>
                      <Td>{node.size}</Td>
                      <Td>{isOwner ? '← owner' : ''}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* ── Cache entry ──────────────────────────────────────────────── */}
          <div style={styles.section}>
            <h3 style={styles.sectionTitle}>Cache Entry</h3>
            {result.entry ? (
              <>
                <table style={styles.table}>
                  <tbody>
                    <Row label="Expires at"
                         value={new Date(result.entry.expiresAt).toLocaleTimeString()} />
                    <Row label="TTL remaining"
                         value={`${Math.round(result.entry.ttlRemainingMs / 1000)} s`} />
                    <Row label="Suggestions"
                         value={`${result.entry.suggestions.length} entries`} />
                  </tbody>
                </table>
                <ol style={styles.suggestionList}>
                  {result.entry.suggestions.map(s => (
                    <li key={s.query} style={styles.suggestionItem}>
                      <span style={styles.suggQuery}>{s.query}</span>
                      <span style={styles.suggMeta}>
                        score {s.score.toLocaleString()} · {s.count.toLocaleString()} searches
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <p style={styles.empty}>No entry cached for this prefix.</p>
            )}
          </div>

          {/* ── Metrics ──────────────────────────────────────────────────── */}
          <div style={styles.section}>
            <h3 style={styles.sectionTitle}>System Metrics</h3>
            <div style={styles.metricsGrid}>
              <Metric label="Cache hits"   value={result.metrics.cacheHits.toLocaleString()} />
              <Metric label="Cache misses" value={result.metrics.cacheMisses.toLocaleString()} />
              <Metric label="Hit rate"     value={result.metrics.hitRate} accent />
              <Metric label="DB reads"     value={result.metrics.dbReads.toLocaleString()} />
              <Metric label="DB writes"    value={result.metrics.dbWrites.toLocaleString()} />
              <Metric label="Avg latency"  value={`${result.metrics.avgLatencyMs} ms`} />
            </div>
          </div>

        </div>
      )}
    </section>
  );
}

// ── Small helper components ───────────────────────────────────────────────────

function Row({
  label,
  value,
  mono,
  highlight,
  valueStyle,
}: {
  label: string;
  value: string;
  mono?: boolean;
  highlight?: boolean;
  valueStyle?: React.CSSProperties;
}) {
  return (
    <tr>
      <td style={styles.rowLabel}>{label}</td>
      <td style={{
        ...styles.rowValue,
        ...(mono      ? styles.mono      : {}),
        ...(highlight ? styles.highlight : {}),
        ...valueStyle,
      }}>
        {value}
      </td>
    </tr>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th style={styles.th}>{children}</th>;
}

function Td({ children, mono }: { children: React.ReactNode; mono?: boolean }) {
  return <td style={{ ...styles.td, ...(mono ? styles.mono : {}) }}>{children}</td>;
}

function Metric({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div style={styles.metricBox}>
      <div style={{ ...styles.metricValue, ...(accent ? styles.metricAccent : {}) }}>{value}</div>
      <div style={styles.metricLabel}>{label}</div>
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = {
  panel: {
    marginTop:  '32px',
    borderTop:  '1px solid #e0e0e0',
    paddingTop: '20px',
  },
  title: {
    fontSize:     '16px',
    fontWeight:   600,
    color:        '#333',
    marginBottom: '12px',
  },
  inputRow: {
    display: 'flex',
    gap:     '8px',
  },
  input: {
    flex:      1,
    fontSize:  '14px',
    padding:   '8px 12px',
  },
  lookupBtn: {
    padding:   '8px 16px',
    fontSize:  '14px',
    background: '#5c6bc0',
  },
  error: {
    color:     '#c62828',
    fontSize:  '13px',
    marginTop: '8px',
  },
  results: {
    marginTop: '16px',
  },
  section: {
    marginBottom: '20px',
  },
  sectionTitle: {
    fontSize:     '13px',
    fontWeight:   600,
    color:        '#555',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
    marginBottom:  '8px',
    borderBottom:  '1px solid #eee',
    paddingBottom: '4px',
  },
  hint: {
    fontSize:     '12px',
    color:        '#888',
    marginBottom: '8px',
    fontStyle:    'italic',
  },
  table: {
    borderCollapse: 'collapse' as const,
    fontSize:       '13px',
  },
  th: {
    textAlign:     'left' as const,
    padding:       '4px 12px 4px 0',
    fontSize:      '12px',
    color:         '#888',
    fontWeight:    600,
    borderBottom:  '1px solid #eee',
  },
  td: {
    padding:      '5px 12px 5px 0',
    color:        '#333',
    verticalAlign: 'top' as const,
    borderBottom:  '1px solid #f5f5f5',
  },
  ownerRow: {
    background: '#f0f4ff',
  },
  rowLabel: {
    padding:     '5px 16px 5px 0',
    color:       '#888',
    fontSize:    '13px',
    whiteSpace:  'nowrap' as const,
  },
  rowValue: {
    padding:   '5px 0',
    color:     '#1a1a1a',
    fontSize:  '13px',
  },
  mono: {
    fontFamily: 'monospace',
    fontSize:   '13px',
  },
  highlight: {
    color:      '#1a73e8',
    fontWeight: 600,
  },
  suggestionList: {
    marginTop:  '8px',
    paddingLeft: '16px',
    fontSize:   '13px',
  },
  suggestionItem: {
    display:         'flex',
    justifyContent:  'space-between',
    padding:         '3px 0',
    borderBottom:    '1px solid #f5f5f5',
  },
  suggQuery: {
    color: '#1a1a1a',
  },
  suggMeta: {
    color:    '#999',
    fontSize: '12px',
  },
  empty: {
    color:    '#999',
    fontSize: '13px',
    fontStyle: 'italic',
  },
  metricsGrid: {
    display:             'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap:                 '8px',
  },
  metricBox: {
    background:   '#f8f9fa',
    borderRadius: '4px',
    padding:      '10px 12px',
    textAlign:    'center' as const,
  },
  metricValue: {
    fontSize:   '18px',
    fontWeight: 600,
    color:      '#1a1a1a',
  },
  metricAccent: {
    color: '#1a73e8',
  },
  metricLabel: {
    fontSize:  '11px',
    color:     '#888',
    marginTop: '2px',
  },
};
