import { useState, useRef, useCallback } from 'react';
import { SuggestionsDropdown } from './SuggestionsDropdown';
import * as api from '../services/api';
import type { Suggestion, SuggestResult } from '../types';

interface Props {
  onSearch: (query: string) => void; // called when user submits a search
}

const DEBOUNCE_MS = 300;

export function SearchBox({ onSearch }: Props) {
  const [inputValue,  setInputValue]  = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [open,        setOpen]        = useState(false);
  const [loading,     setLoading]     = useState(false);
  const [meta,        setMeta]        = useState<Omit<SuggestResult, 'suggestions'> | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const abortRef    = useRef<AbortController>();

  // ── Fetch suggestions (debounced) ──────────────────────────────────────────

  const fetchSuggestions = useCallback(async (prefix: string) => {
    if (!prefix.trim()) {
      setSuggestions([]);
      setOpen(false);
      return;
    }

    abortRef.current?.abort();
    abortRef.current = new AbortController();
    setLoading(true);

    try {
      const result = await api.getSuggestions(prefix, abortRef.current.signal);
      setSuggestions(result.suggestions);
      setMeta({ cacheHit: result.cacheHit, nodeId: result.nodeId, latencyMs: result.latencyMs });
      setOpen(result.suggestions.length > 0);
      setActiveIndex(-1);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSuggestions([]);
        setOpen(false);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // ── Input change ───────────────────────────────────────────────────────────

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInputValue(value);

    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchSuggestions(value), DEBOUNCE_MS);
  };

  // ── Submit ─────────────────────────────────────────────────────────────────

  const submit = useCallback((query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setInputValue(trimmed);
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    onSearch(trimmed);
  }, [onSearch]);

  // ── Keyboard navigation ────────────────────────────────────────────────────

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter must work even when the dropdown is closed (e.g. after Escape or
    // when no suggestions matched). Arrow/Escape are only meaningful when open.
    if (e.key === 'Enter') {
      e.preventDefault();
      if (open && activeIndex >= 0) {
        submit(suggestions[activeIndex].query);
      } else {
        submit(inputValue);
      }
      return;
    }

    if (!open) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex(i => Math.min(i + 1, suggestions.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex(i => Math.max(i - 1, -1));
        break;
      case 'Escape':
        setSuggestions([]);
        setOpen(false);
        setActiveIndex(-1);
        break;
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div style={styles.wrapper}>
      <div style={styles.inputRow}>
        <div style={styles.inputWrap}>
          <input
            className="search-input"
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            value={inputValue}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onBlur={() => setOpen(false)}
            placeholder="Search…"
            autoComplete="off"
          />
          {loading && <span style={styles.spinner}>…</span>}
          {/* Dropdown sits inside the relative wrapper so it aligns to the input */}
          {open && (
            <SuggestionsDropdown
              suggestions={suggestions}
              activeIndex={activeIndex}
              onSelect={submit}
              onMouseEnter={setActiveIndex}
            />
          )}
        </div>

        <button
          className="search-btn"
          onClick={() => submit(inputValue)}
        >
          Search
        </button>
      </div>

      {/* Per-request metadata — useful for viva demo */}
      {meta && (
        <div style={styles.meta}>
          <span style={{ color: meta.cacheHit ? '#2e7d32' : '#c62828' }}>
            {meta.cacheHit ? 'Cache HIT' : 'Cache MISS'}
          </span>
          {' · '}
          <span>{meta.nodeId}</span>
          {' · '}
          <span>{meta.latencyMs} ms</span>
        </div>
      )}
    </div>
  );
}

const styles = {
  wrapper: {
    width: '100%',
  },
  inputRow: {
    display:   'flex',
    gap:       '8px',
  },
  inputWrap: {
    position:  'relative' as const,
    flex:      1,
  },
  // .search-input defined in app.css (needs :focus pseudo-class)
  spinner: {
    position:  'absolute' as const,
    right:     '10px',
    top:       '50%',
    transform: 'translateY(-50%)',
    color:     '#888',
    fontSize:  '18px',
    pointerEvents: 'none' as const,
  },
  // .search-btn defined in app.css (needs :hover/:active pseudo-classes)
  meta: {
    marginTop:  '6px',
    fontSize:   '12px',
    color:      '#666',
  },
};
