import type { SearchResult as SearchResultType } from '../types';

interface Props {
  result: SearchResultType;
}

// Displays the dummy response from POST /search together with request metadata.
export function SearchResult({ result }: Props) {
  return (
    <div style={styles.box} role="status" aria-live="polite">
      <span style={styles.label}>{result.message}</span>
      <span style={styles.query}>"{result.query}"</span>
      <span style={styles.badge}>{result.latencyMs} ms</span>
    </div>
  );
}

const styles = {
  box: {
    display:      'flex',
    alignItems:   'center',
    gap:          '8px',
    marginTop:    '16px',
    padding:      '10px 14px',
    background:   '#f1f8ff',
    border:       '1px solid #c8e6ff',
    borderRadius: '4px',
    fontSize:     '14px',
  },
  label: {
    color:      '#1a73e8',
    fontWeight: 600,
  },
  query: {
    color: '#333',
    flex:  1,
  },
  badge: {
    fontSize:   '11px',
    color:      '#666',
    background: '#e8f0fe',
    padding:    '2px 6px',
    borderRadius: '10px',
  },
};
