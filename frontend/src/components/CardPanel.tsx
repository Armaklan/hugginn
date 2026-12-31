import { Suspense, lazy, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { BoardElement, JournalNote } from '../types';
import type { NotePayload } from '../api';

// Crepe/Milkdown est lourd : l'éditeur n'est chargé qu'à l'ouverture d'une carte.
const JournalEditor = lazy(() => import('./JournalEditor'));

interface CardPanelProps {
  roomId: string;
  /** Carte active du tableau, ou null si aucune carte n'est ouverte. */
  card: BoardElement | null;
  /** Note liée contenant le contenu riche de la carte. */
  note: JournalNote | undefined;
  userName: string;
  userColor: string;
  onSaveProjection: (note: NotePayload) => void;
  onPatchCard: (id: string, data: Record<string, unknown>) => void;
  onDeleteCard: (id: string) => void;
  onNotify?: (message: string) => void;
}

/**
 * Panel d'édition d'une carte du tableau : couleur de bordure, tags et contenu
 * riche collaboratif (même éditeur Crepe/Yjs que le journal, via la note liée).
 */
export default function CardPanel({ roomId, card, note, userName, userColor, onSaveProjection, onPatchCard, onDeleteCard, onNotify }: CardPanelProps) {
  const [tagsText, setTagsText] = useState(() => ((card?.data.tags as string[] | undefined) || []).join(', '));

  if (!card) {
    return <div className="card-panel"><p className="empty-copy">Cliquez sur une carte du tableau pour ouvrir son contenu, ou créez-en une avec l’outil Carte (C).</p></div>;
  }
  const data = card.data;
  const noteId = typeof data.noteId === 'string' ? data.noteId : null;
  const color = typeof data.color === 'string' ? data.color : '#d7b46a';
  const commitTags = () => {
    const tags = tagsText.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 8);
    onPatchCard(card.id, { tags });
  };

  return <div className="card-panel">
    <div className="card-panel-fields">
      <label className="card-color-field">
        <span className="field-label">BORDURE</span>
        <input type="color" value={color} aria-label="Couleur de bordure de la carte" onChange={(event) => onPatchCard(card.id, { color: event.target.value })} />
      </label>
      <label className="card-tags-field">
        <span className="field-label">TAGS</span>
        <input
          value={tagsText}
          placeholder="indice, porte, piège…"
          aria-label="Tags de la carte, séparés par des virgules"
          onChange={(event) => setTagsText(event.target.value)}
          onBlur={commitTags}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitTags(); } }}
        />
      </label>
    </div>
    {noteId ? <Suspense fallback={<div className="note-editor"><p className="journal-panel-hint"><LoaderCircle size={12} className="spin" />Ouverture de l'éditeur collaboratif…</p></div>}>
      <JournalEditor
        key={noteId}
        roomId={roomId}
        noteId={noteId}
        initialTitle={note?.title ?? String(data.label ?? '')}
        initialContent={note?.content ?? ''}
        userName={userName}
        userColor={userColor}
        onDelete={() => onDeleteCard(card.id)}
        onSaveProjection={onSaveProjection}
        onNotify={onNotify}
      />
    </Suspense> : <p className="empty-copy">Le contenu de cette carte n’est pas encore synchronisé.</p>}
  </div>;
}
