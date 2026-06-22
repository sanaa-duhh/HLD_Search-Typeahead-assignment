import type { Suggestion } from '../types';

interface Props {
  suggestions:  Suggestion[];
  activeIndex:  number;          // -1 = nothing highlighted
  onSelect:     (query: string) => void;
  onMouseEnter: (index: number)  => void;
}

// Purely presentational — renders the suggestion list below the search box.
// Keyboard navigation state lives in SearchBox; this component only reacts to it.
export function SuggestionsDropdown({ suggestions, activeIndex, onSelect, onMouseEnter }: Props) {
  if (suggestions.length === 0) return null;

  return (
    <ul role="listbox" style={styles.list}>
      {suggestions.map((s, i) => (
        <li
          key={s.query}
          role="option"
          aria-selected={i === activeIndex}
          className={`suggestion-item${i === activeIndex ? ' suggestion-item--active' : ''}`}
          onMouseDown={(e) => {
            // mouseDown fires before the input's onBlur, preventing the dropdown
            // from closing before the click is registered.
            e.preventDefault();
            onSelect(s.query);
          }}
          onMouseEnter={() => onMouseEnter(i)}
        >
          <span style={styles.query}>{s.query}</span>
          <span style={styles.score}>{s.count.toLocaleString()} searches</span>
        </li>
      ))}
    </ul>
  );
}

const styles = {
  list: {
    position:        'absolute' as const,
    top:             '100%',
    left:            0,
    right:           0,
    margin:          0,
    padding:         0,
    listStyle:       'none',
    background:      '#fff',
    border:          '1px solid #d0d0d0',
    borderTop:       'none',
    borderRadius:    '0 0 4px 4px',
    boxShadow:       '0 4px 12px rgba(0,0,0,0.1)',
    zIndex:          100,
    maxHeight:       '320px',
    overflowY:       'auto' as const,
  },
  // .suggestion-item and .suggestion-item--active defined in app.css
  query: {
    color: '#1a1a1a',
  },
  score: {
    color:    '#888',
    fontSize: '12px',
  },
};
