import { Suspense, lazy, useEffect, useState } from 'react';
import { BookOpen, ChevronRight, LoaderCircle, Plus } from 'lucide-react';
import type { JournalNote } from '../types';
import type { NotePayload } from '../api';
import JournalPopoutLink from './JournalPopoutLink';

// Crepe/Milkdown est lourd : l'éditeur n'est chargé qu'à l'ouverture d'une note.
const JournalEditor = lazy(() => import('./JournalEditor'));

interface JournalPanelProps {
  roomId: string;
  notes: JournalNote[];
  userName: string;
  userColor: string;
  onCreateNote: () => Promise<JournalNote>;
  onSave: (note: NotePayload) => void;
  onDelete: (id: string) => void;
  onNotify?: (message: string) => void;
}

const dateLabel = (value: string) => new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

/** Aperçu de liste : le contenu est du markdown, on en retire la syntaxe. */
const previewText = (content: string) => content
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/[#>*_`~|[\]()!-]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

export default function JournalPanel({ roomId, notes, userName, userColor, onCreateNote, onSave, onDelete, onNotify }: JournalPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createdNote, setCreatedNote] = useState<JournalNote | null>(null);
  const [creating, setCreating] = useState(false);
  const sorted = notes.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const selected = notes.find((note) => note.id === selectedId)
    || (createdNote && createdNote.id === selectedId ? createdNote : null);

  // Une note créée via l'API rejoint l'état de la salle par diffusion :
  // on peut alors abandonner la copie locale de repli.
  useEffect(() => {
    if (createdNote && notes.some((note) => note.id === createdNote.id)) setCreatedNote(null);
  }, [notes, createdNote]);

  const createNote = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const note = await onCreateNote();
      setCreatedNote(note);
      setSelectedId(note.id);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : 'Création impossible');
    } finally {
      setCreating(false);
    }
  };

  if (selected) {
    return <Suspense fallback={<div className="note-editor"><p className="journal-panel-hint"><LoaderCircle size={12} className="spin" />Ouverture de l'éditeur collaboratif…</p></div>}>
      <JournalEditor
        key={selected.id}
        roomId={roomId}
        noteId={selected.id}
        initialTitle={selected.title}
        initialContent={selected.content}
        userName={userName}
        userColor={userColor}
        onBack={() => setSelectedId(null)}
        onDelete={() => { onDelete(selected.id); setSelectedId(null); }}
        onSaveProjection={onSave}
        onNotify={onNotify}
        showPopoutLink
        selectTitleOnMount={createdNote?.id === selected.id}
      />
    </Suspense>;
  }

  return (
    <div className="journal-panel">
      <button className="primary-button compact journal-new" onClick={createNote} disabled={creating}>
        {creating ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}Nouvelle note
      </button>
      <p className="journal-panel-hint"><BookOpen size={12} />Journaux collaboratifs enrichis, éditables à plusieurs en direct.</p>
      <div className="journal-note-list">
        {sorted.map((note) => (
          <div key={note.id} className="journal-note-row" role="button" tabIndex={0}
            onClick={() => setSelectedId(note.id)}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setSelectedId(note.id); }}>
            <span className="journal-note-copy">
              <strong>{note.title}</strong>
              <small>{previewText(note.content).slice(0, 80) || 'Note vide'}</small>
              <span className="journal-note-meta">{note.author} · {dateLabel(note.updatedAt)}</span>
            </span>
            <JournalPopoutLink roomId={roomId} noteId={note.id} onOpenError={() => onNotify?.('Le navigateur a bloqué la fenêtre détachée.')} />
            <ChevronRight size={14} />
          </div>
        ))}
        {sorted.length === 0 && <p className="empty-copy">Aucune note pour le moment. Créez le premier journal de la campagne.</p>}
      </div>
    </div>
  );
}
