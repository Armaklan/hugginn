import { useState, type FormEvent } from 'react';
import { Check, Search, Users } from 'lucide-react';
import type { Character } from '../types';
import type { MacroPromptRequest } from '../macroRuntime';
import { ModalShell } from './ModalShell';

interface MacroPromptModalProps {
  request: MacroPromptRequest;
  characters: Character[];
  /** Résout la promesse de saisie de la macro. */
  onSubmit: (value: unknown) => void;
  /** Annule la saisie : interrompt la macro (ou répond false pour un confirm). */
  onCancel: () => void;
}

/** Modale de saisie demandée par une macro en cours d'exécution (api.selectCharacters,
 *  api.promptNumber, api.promptText, api.confirm). */
export default function MacroPromptModal({ request, characters, onSubmit, onCancel }: MacroPromptModalProps) {
  if (request.kind === 'confirm') {
    return <ModalShell title={request.title} eyebrow="MACRO" onClose={onCancel}>
      <div className="macro-prompt-body">
        {request.message && <p className="macro-prompt-message">{request.message}</p>}
      </div>
      <footer className="modal-footer">
        <button type="button" className="text-button" onClick={onCancel}>Annuler</button>
        <button type="button" className="primary-button" autoFocus onClick={() => onSubmit(true)}>
          <Check size={15} />{request.confirmLabel || 'Confirmer'}
        </button>
      </footer>
    </ModalShell>;
  }

  if (request.kind === 'characters') {
    return <CharacterSelectPrompt request={request} characters={characters} onSubmit={onSubmit} onCancel={onCancel} />;
  }

  if (request.kind === 'number') {
    return <NumberPrompt request={request} onSubmit={onSubmit} onCancel={onCancel} />;
  }

  return <TextPrompt request={request} onSubmit={onSubmit} onCancel={onCancel} />;
}

function CharacterSelectPrompt({ request, characters, onSubmit, onCancel }: { request: Extract<MacroPromptRequest, { kind: 'characters' }>; characters: Character[]; onSubmit: (value: unknown) => void; onCancel: () => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const normalized = filter.trim().toLocaleLowerCase('fr-FR');
  const visible = normalized
    ? characters.filter((character) => `${character.name} ${character.class}`.toLocaleLowerCase('fr-FR').includes(normalized))
    : characters;
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  return <ModalShell title={request.title} eyebrow="MACRO" onClose={onCancel}>
    <div className="macro-prompt-body">
      {request.description && <p className="macro-prompt-message">{request.description}</p>}
      <div className="macro-prompt-filter">
        <Search size={14} />
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filtrer les personnages…" aria-label="Filtrer les personnages" />
        <button type="button" className="text-button" onClick={() => setSelected(characters.map((character) => character.id))}>Tous</button>
        <button type="button" className="text-button" onClick={() => setSelected([])}>Aucun</button>
      </div>
      <div className="macro-prompt-characters">
        {visible.map((character) => <label key={character.id} className={'macro-prompt-character' + (selected.includes(character.id) ? ' selected' : '')}>
          <input type="checkbox" checked={selected.includes(character.id)} onChange={() => toggle(character.id)} />
          <img src={character.avatar} alt="" />
          <span><strong>{character.name}</strong><small>{character.class}{character.player ? ` · ${character.player}` : ''}</small></span>
        </label>)}
        {visible.length === 0 && <p className="empty-copy">Aucun personnage ne correspond.</p>}
      </div>
    </div>
    <footer className="modal-footer">
      <span><Users size={13} /> {selected.length} sélectionné{selected.length > 1 ? 's' : ''}</span>
      <span>
        <button type="button" className="text-button" onClick={onCancel}>Annuler</button>
        <button type="button" className="primary-button" disabled={selected.length === 0} onClick={() => onSubmit(selected)}>
          <Check size={15} />Valider
        </button>
      </span>
    </footer>
  </ModalShell>;
}

function NumberPrompt({ request, onSubmit, onCancel }: { request: Extract<MacroPromptRequest, { kind: 'number' }>; onSubmit: (value: unknown) => void; onCancel: () => void }) {
  const [value, setValue] = useState(request.defaultValue !== undefined ? String(request.defaultValue) : '');
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(value.replace(',', '.'));
    if (!value.trim() || !Number.isFinite(parsed)) { setError('Saisissez un nombre valide.'); return; }
    if (request.min !== undefined && parsed < request.min) { setError(`Minimum : ${request.min}.`); return; }
    if (request.max !== undefined && parsed > request.max) { setError(`Maximum : ${request.max}.`); return; }
    onSubmit(parsed);
  };
  return <ModalShell title={request.title} eyebrow="MACRO" onClose={onCancel}>
    <form onSubmit={submit}>
      <div className="macro-prompt-body">
        {request.label && <label className="field-label" htmlFor="macro-prompt-number">{request.label}</label>}
        <input
          id="macro-prompt-number"
          className="macro-prompt-input"
          type="number"
          autoFocus
          value={value}
          min={request.min}
          max={request.max}
          onChange={(event) => { setValue(event.target.value); setError(''); }}
        />
        {error && <p className="macro-prompt-error">{error}</p>}
      </div>
      <footer className="modal-footer">
        <button type="button" className="text-button" onClick={onCancel}>Annuler</button>
        <button type="submit" className="primary-button"><Check size={15} />Valider</button>
      </footer>
    </form>
  </ModalShell>;
}

function TextPrompt({ request, onSubmit, onCancel }: { request: Extract<MacroPromptRequest, { kind: 'text' }>; onSubmit: (value: unknown) => void; onCancel: () => void }) {
  const [value, setValue] = useState(request.defaultValue ?? '');
  const submit = (event: FormEvent) => { event.preventDefault(); onSubmit(value); };
  return <ModalShell title={request.title} eyebrow="MACRO" onClose={onCancel}>
    <form onSubmit={submit}>
      <div className="macro-prompt-body">
        {request.label && <label className="field-label" htmlFor="macro-prompt-text">{request.label}</label>}
        <input
          id="macro-prompt-text"
          className="macro-prompt-input"
          type="text"
          autoFocus
          value={value}
          placeholder={request.placeholder}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <footer className="modal-footer">
        <button type="button" className="text-button" onClick={onCancel}>Annuler</button>
        <button type="submit" className="primary-button"><Check size={15} />Valider</button>
      </footer>
    </form>
  </ModalShell>;
}
