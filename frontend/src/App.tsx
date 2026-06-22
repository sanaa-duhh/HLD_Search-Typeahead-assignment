import { useState, useCallback } from 'react';
import { SearchBox }       from './components/SearchBox';
import { SearchResult }    from './components/SearchResult';
import { TrendingPanel }   from './components/TrendingPanel';
import { CacheDebugPanel } from './components/CacheDebugPanel';
import * as api from './services/api';
import type { SearchResult as SearchResultType } from './types';

// ── App ───────────────────────────────────────────────────────────────────────
//
// Single-page layout. App owns:
//   - searchResult  → set after POST /search succeeds
//   - trendingKey   → incremented after each search to trigger a TrendingPanel
//                     re-fetch, picking up any changes the search caused
//   - searchError   → displayed if POST /search returns an error

export default function App() {
  const [searchResult, setSearchResult] = useState<SearchResultType | null>(null);
  const [searchError,  setSearchError]  = useState<string | null>(null);
  const [trendingKey,  setTrendingKey]  = useState(0);

  // Called by SearchBox (keyboard Enter or button click) and TrendingPanel (item click).
  const handleSearch = useCallback(async (query: string) => {
    setSearchError(null);
    try {
      const result = await api.postSearch(query);
      setSearchResult(result);
      // Increment key so TrendingPanel re-fetches after the batch queue has a
      // chance to update rankings. The leaderboard refreshes every 30 s server-side;
      // this re-fetch shows the latest available snapshot immediately.
      setTrendingKey(k => k + 1);
    } catch (err) {
      setSearchError((err as Error).message);
    }
  }, []);

  return (
    <div style={styles.page}>
      <main style={styles.card}>
        <h1 style={styles.heading}>Search Typeahead</h1>

        <SearchBox onSearch={handleSearch} />

        {searchError && (
          <p style={styles.error} role="alert">{searchError}</p>
        )}

        {searchResult && (
          <SearchResult result={searchResult} />
        )}

        <TrendingPanel
          onSelect={handleSearch}
          refreshKey={trendingKey}
        />

        <CacheDebugPanel />
      </main>
    </div>
  );
}

const styles = {
  page: {
    minHeight:       '100vh',
    background:      '#f8f9fa',
    display:         'flex',
    justifyContent:  'center',
    padding:         '40px 16px',
    boxSizing:       'border-box' as const,
  },
  card: {
    width:        '100%',
    maxWidth:     '640px',
    background:   '#fff',
    borderRadius: '8px',
    padding:      '32px 28px',
    boxShadow:    '0 2px 12px rgba(0,0,0,0.08)',
    height:       'fit-content',
  },
  heading: {
    margin:       '0 0 24px',
    fontSize:     '22px',
    fontWeight:   700,
    color:        '#1a1a1a',
  },
  error: {
    marginTop: '12px',
    color:     '#c62828',
    fontSize:  '14px',
  },
};
