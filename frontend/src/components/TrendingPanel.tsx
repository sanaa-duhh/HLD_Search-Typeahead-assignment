import { useState, useEffect } from 'react';
import * as api from '../services/api';
import type { Suggestion } from '../types';

interface Props {
  onSelect:    (query: string) => void; // clicking a trending item triggers a search
  refreshKey:  number;                  // increment to force a re-fetch after a search
}

// Fetches the trending leaderboard on mount and whenever refreshKey changes.
// Clicking an item passes the query up to App, which calls POST /search.
export function TrendingPanel({ onSelect, refreshKey }: Props) {
  const [items,     setItems]     = useState<Suggestion[]>([]);
  const [updatedAt, setUpdatedAt] = useState('');
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    api.getTrending()
      .then(result => {
        if (cancelled) return;
        setItems(result.trending);
        setUpdatedAt(result.updatedAt);
      })
      .catch(err => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [refreshKey]);

  const formattedTime = updatedAt
    ? new Date(updatedAt).toLocaleTimeString()
    : '';

  return (
    <section style={styles.panel}>
      <div style={styles.header}>
        <h2 style={styles.title}>Trending Searches</h2>
        {formattedTime && (
          <span style={styles.timestamp}>updated {formattedTime}</span>
        )}
      </div>

      {loading && <p style={styles.status}>Loading…</p>}
      {error   && <p style={styles.error}>Error: {error}</p>}

      {!loading && !error && (
        <ol style={styles.list}>
          {items.map((item, i) => (
            <li key={item.query} style={styles.item}>
              <span style={styles.rank}>{i + 1}</span>
              <button
                className="trending-btn"
                onClick={() => onSelect(item.query)}
                title={`score ${item.score}`}
              >
                {item.query}
              </button>
              <span style={styles.count}>{item.count.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const styles = {
  panel: {
    marginTop:    '32px',
    borderTop:    '1px solid #e0e0e0',
    paddingTop:   '20px',
  },
  header: {
    display:        'flex',
    alignItems:     'baseline',
    gap:            '12px',
    marginBottom:   '12px',
  },
  title: {
    margin:   0,
    fontSize: '16px',
    color:    '#333',
    fontWeight: 600,
  },
  timestamp: {
    fontSize: '12px',
    color:    '#999',
  },
  status: {
    color:    '#888',
    fontSize: '14px',
  },
  error: {
    color:    '#c62828',
    fontSize: '14px',
  },
  list: {
    margin:     0,
    padding:    0,
    listStyle:  'none',
  },
  item: {
    display:     'flex',
    alignItems:  'center',
    gap:         '10px',
    padding:     '6px 0',
    borderBottom: '1px solid #f5f5f5',
  },
  rank: {
    width:      '20px',
    textAlign:  'right' as const,
    color:      '#bbb',
    fontSize:   '13px',
    flexShrink: 0,
  },
  // .trending-btn defined in app.css (needs :hover pseudo-class)
  count: {
    fontSize:   '12px',
    color:      '#999',
    flexShrink: 0,
  },
};
