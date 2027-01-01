import { useEffect, useState } from 'react';
import { BookOpen, ChevronRight, Dices, Grid3X3, Map as MapIcon, MessageSquare, Music, Play, Search, Square, X } from 'lucide-react';
import type { SearchCommand, SearchResult } from '../search';

export type { SearchResult } from '../search';

interface SearchPaletteProps {
  query: string;
  results: SearchResult[];
  command?: SearchCommand | null;
  onQuery: (value: string) => void;
  onClose: () => void;
  onSelect: (result: SearchResult) => void;
  onCommand?: (command: SearchCommand) => void;
}

const resultKey = (result: SearchResult) => result.kind + '-' + (result.action || 'open') + '-' + result.id;

function ResultIcon({ result }: { result: SearchResult }) {
  if (result.avatar) return <img src={result.avatar} alt="" />;
  return <span className="search-result-icon" aria-hidden="true">
    {result.kind === 'panel'
      ? <Grid3X3 size={15} />
      : result.kind === 'scene'
        ? result.action === 'activate' ? <Play size={15} /> : <MapIcon size={15} />
        : result.kind === 'journal'
          ? <BookOpen size={15} />
          : result.kind === 'music'
            ? result.action === 'play' ? <Play size={15} /> : result.action === 'stop' ? <Square size={15} /> : <Music size={15} />
            : <Search size={15} />}
  </span>;
}

export default function SearchPalette({ query, results, command, onQuery, onClose, onSelect, onCommand }: SearchPaletteProps) {
  const normalized = query.trim();
  const [activePosition, setActivePosition] = useState(0);
  const enabledIndexes = results.reduce<number[]>((indexes, result, index) => {
    if (!result.disabled) indexes.push(index);
    return indexes;
  }, []);
  const resultSignature = results.map((result, index) => `${index}:${resultKey(result)}:${result.disabled ? 1 : 0}`).join('|');
  const currentPosition = Math.max(0, Math.min(activePosition, Math.max(0, enabledIndexes.length - 1)));
  const activeIndex = enabledIndexes.length ? enabledIndexes[currentPosition] : -1;
  const activeResult = activeIndex >= 0 ? results[activeIndex] : null;

  useEffect(() => { setActivePosition(0); }, [query, resultSignature]);
  useEffect(() => {
    if (activeIndex < 0 || typeof document === 'undefined') return;
    document.getElementById(`search-option-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  const moveActive = (direction: 1 | -1) => {
    if (!enabledIndexes.length) return;
    setActivePosition((current) => {
      const normalizedCurrent = Math.max(0, Math.min(current, enabledIndexes.length - 1));
      return (normalizedCurrent + direction + enabledIndexes.length) % enabledIndexes.length;
    });
  };
  const commandTitle = command?.kind === 'msg'
    ? 'Envoyer dans le chat'
    : command?.kind === 'roll'
      ? `Lancer ${command.value || 'les dés'}`
      : '';
  const commandSubtitle = command?.valid
    ? command.kind === 'msg' ? command.value : 'Comme dans le lanceur de dés, animation 3D comprise'
    : command?.kind === 'msg'
      ? 'Ajoutez un message : /msg ou /m suivi de votre message'
      : 'Ajoutez une formule : /roll ou /r suivi de 1d6';

  return (
    <div className="search-palette-backdrop" onClick={onClose} role="presentation">
      <div className="search-palette" role="dialog" aria-label="Recherche et commandes dans la campagne" onClick={(event) => event.stopPropagation()}>
        <div className="search-palette-input">
          <Search size={16} />
          <input
            autoFocus
            value={query}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={Boolean(command || normalized)}
            aria-controls="search-results"
            aria-activedescendant={command ? 'search-command-option' : activeIndex >= 0 ? `search-option-${activeIndex}` : undefined}
            onChange={(event) => { setActivePosition(0); onQuery(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (!command) moveActive(event.key === 'ArrowDown' ? 1 : -1);
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                if (command) {
                  if (command.valid) onCommand?.(command);
                } else if (activeResult) onSelect(activeResult);
              }
            }}
            placeholder="Rechercher ou taper /msg, /m, /roll, /r…"
            aria-label="Rechercher ou saisir une commande dans la campagne"
          />
          {query && <button type="button" onClick={() => { setActivePosition(0); onQuery(''); }} aria-label="Effacer la recherche"><X size={13} /></button>}
          <kbd>Ctrl+Espace</kbd>
        </div>
        {command ? <div id="search-results" className="search-palette-results search-command-results" role="listbox">
          <button
            id="search-command-option"
            type="button"
            role="option"
            aria-selected={command.valid}
            tabIndex={-1}
            className="search-command-result active"
            disabled={!command.valid}
            onClick={() => { if (command.valid) onCommand?.(command); }}
          >
            <span className="search-result-icon" aria-hidden="true">{command.kind === 'msg' ? <MessageSquare size={15} /> : <Dices size={15} />}</span>
            <span><strong>{commandTitle}</strong><small>{commandSubtitle}</small></span>
            <kbd>Entrée</kbd>
          </button>
        </div> : normalized ? <div id="search-results" className="search-palette-results" role="listbox" aria-label="Propositions">
          {results.length ? results.map((result, index) => {
            const position = enabledIndexes.indexOf(index);
            const active = index === activeIndex;
            return <button
              id={`search-option-${index}`}
              type="button"
              role="option"
              aria-selected={active}
              tabIndex={-1}
              key={resultKey(result)}
              className={active ? 'active' : ''}
              disabled={result.disabled}
              title={result.disabled ? result.subtitle : undefined}
              onMouseEnter={() => { if (position >= 0) setActivePosition(position); }}
              onClick={() => onSelect(result)}
            >
              <ResultIcon result={result} />
              <span><strong>{result.title}</strong><small>{result.subtitle}</small></span>
              {result.action === 'activate' || result.action === 'play' ? <Play size={13} /> : result.action === 'stop' ? <Square size={13} /> : <ChevronRight size={13} />}
            </button>;
          }) : <p>Aucun résultat</p>}
        </div> : null}
        {!normalized && <p className="search-palette-hint">Recherchez parmi les panels, personnages, éléments, scènes, journals et musiques.<br /><span className="search-command-hints"><code>F1–F8</code> pour les panels · <code>/msg</code> ou <code>/m</code> pour le chat · <code>/roll</code> ou <code>/r</code> pour les dés.</span><br /><span className="search-command-hints"><kbd>↑↓</kbd> naviguer · <kbd>Entrée</kbd> valider · <kbd>Échap</kbd> fermer</span></p>}
      </div>
    </div>
  );
}
