import { ChevronRight, Search, X } from 'lucide-react';

export interface SearchResult {
  id: string;
  kind: 'character' | 'element';
  title: string;
  subtitle: string;
  avatar: string;
}

interface SearchPaletteProps {
  query: string;
  results: SearchResult[];
  onQuery: (value: string) => void;
  onClose: () => void;
  onSelect: (result: SearchResult) => void;
}

export default function SearchPalette({ query, results, onQuery, onClose, onSelect }: SearchPaletteProps) {
  const normalized = query.trim();
  return (
    <div className="search-palette-backdrop" onClick={onClose} role="presentation">
      <div className="search-palette" role="dialog" aria-label="Recherche dans la campagne" onClick={(event) => event.stopPropagation()}>
        <div className="search-palette-input">
          <Search size={16} />
          <input
            autoFocus
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); onClose(); }
              if (event.key === 'Enter' && results.length > 0) { event.preventDefault(); onSelect(results[0]); }
            }}
            placeholder="Rechercher un personnage, un élément…"
            aria-label="Rechercher dans la campagne"
          />
          {query && <button onClick={() => onQuery('')} aria-label="Effacer la recherche"><X size={13} /></button>}
          <kbd>Ctrl+Espace</kbd>
        </div>
        {normalized && <div className="search-palette-results">
          {results.length ? results.map((result) => (
            <button key={result.kind + '-' + result.id} onClick={() => onSelect(result)}>
              <img src={result.avatar} alt="" />
              <span><strong>{result.title}</strong><small>{result.subtitle}</small></span>
              <ChevronRight size={13} />
            </button>
          )) : <p>Aucun résultat</p>}
        </div>}
        {!normalized && <p className="search-palette-hint">Recherchez parmi les personnages et les éléments de la scène. <kbd>Échap</kbd> pour fermer.</p>}
      </div>
    </div>
  );
}
