import { Suspense, lazy, useEffect, useState } from 'react';
import { ChevronRight, Globe, LoaderCircle, Lock, Plus } from 'lucide-react';
import type { JournalNote, User } from '../types';
import type { NotePayload } from '../api';
import { notePreview } from '../journalPreview';
import JournalPopoutLink from './JournalPopoutLink';
import NoteVisibilityModal, { type NoteVisibilityPatch } from './NoteVisibilityModal';

// Crepe/Milkdown est lourd : l'éditeur n'est chargé qu'à l'ouverture d'une note.
const JournalEditor = lazy(() => import('./JournalEditor'));

interface JournalPanelProps {
  roomId: string;
  notes: JournalNote[];
  userName: string;
  userColor: string;
  onCreateNote: () => Promise<JournalNote>;
  selectedNoteId?: string | null;
  onSelectNote?: (id: string | null) => void;
  onSave: (note: NotePayload) => void;
  onDelete: (id: string) => void;
  onNotify?: (message: string) => void;
  /** MJ : peut régler la visibilité des journals (public/privé). */
  isGm?: boolean;
  /** Membres de la campagne sélectionnables pour un journal privé (MJ). */
  members?: User[];
  /** Identifiant de l'utilisateur courant (le MJ a toujours accès). */
  currentUserId?: string;
  /** MJ : persiste la visibilité d'un journal. */
  onSaveVisibility?: (id: string, patch: NoteVisibilityPatch) => Promise<void>;
}

const dateLabel = (value: string) => new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

export default function JournalPanel({ roomId, notes, userName, userColor, onCreateNote, selectedNoteId, onSelectNote, onSave, onDelete, onNotify, isGm = false, members = [], currentUserId, onSaveVisibility }: JournalPanelProps) {
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const selectedId = selectedNoteId === undefined ? internalSelectedId : selectedNoteId;
  const selectNote = (id: string | null) => {
    if (onSelectNote) onSelectNote(id);
    else setInternalSelectedId(id);
  };
  const [createdNote, setCreatedNote] = useState<JournalNote | null>(null);
  const [creating, setCreating] = useState(false);
  const [visibilityNoteId, setVisibilityNoteId] = useState<string | null>(null);
  // Les notes liées à une carte du tableau (kind 'card') ne poluient pas le journal.
  const sorted = notes.filter((note) => note.kind !== 'card').slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const selected = notes.find((note) => note.id === selectedId)
    || (createdNote && createdNote.id === selectedId ? createdNote : null);
  const visibilityNote = notes.find((note) => note.id === visibilityNoteId) || null;
  const canManageVisibility = isGm && Boolean(onSaveVisibility);
  // Le MJ a toujours accès : il n'a pas à se cocher lui-même.
  const selectableMembers = members.filter((member) => member.id !== currentUserId);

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
      selectNote(note.id);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : 'Création impossible');
    } finally {
      setCreating(false);
    }
  };

  // Bouton de visibilité d'une ligne de la liste (MJ) ou simple badge « privé ».
  const visibilityControl = (note: JournalNote) => {
    if (canManageVisibility) {
      return <button type="button"
        className="icon-button tiny journal-visibility-button"
        title={note.visibility === 'private' ? 'Journal privé : modifier les accès' : 'Journal public : modifier la visibilité'}
        aria-label={`Visibilité de ${note.title}`}
        onClick={(event) => { event.stopPropagation(); setVisibilityNoteId(note.id); }}
        onKeyDown={(event) => event.stopPropagation()}>
        {note.visibility === 'private' ? <Lock size={13} /> : <Globe size={13} />}
      </button>;
    }
    if (note.visibility === 'private') {
      return <Lock size={12} className="journal-visibility-badge" aria-label="Journal privé" />;
    }
    return null;
  };

  const visibilityModal = visibilityNote && onSaveVisibility
    ? <NoteVisibilityModal
        note={visibilityNote}
        members={selectableMembers}
        onClose={() => setVisibilityNoteId(null)}
        onSave={(patch) => onSaveVisibility(visibilityNote.id, patch)}
      />
    : null;

  if (selected) {
    return <>
      <Suspense fallback={<div className="note-editor"><p className="journal-panel-hint"><LoaderCircle size={12} className="spin" />Ouverture de l'éditeur collaboratif…</p></div>}>
        <JournalEditor
          key={selected.id}
          roomId={roomId}
          noteId={selected.id}
          initialTitle={selected.title}
          initialContent={selected.content}
          userName={userName}
          userColor={userColor}
          onBack={() => selectNote(null)}
          onDelete={() => { onDelete(selected.id); selectNote(null); }}
          onSaveProjection={onSave}
          onNotify={onNotify}
          showPopoutLink
          selectTitleOnMount={createdNote?.id === selected.id}
          noteVisibility={selected.visibility === 'private' ? 'private' : 'public'}
          onEditVisibility={canManageVisibility ? () => setVisibilityNoteId(selected.id) : undefined}
        />
      </Suspense>
      {visibilityModal}
    </>;
  }

  return <>
    <div className="journal-panel">
      <button className="primary-button compact journal-new" onClick={createNote} disabled={creating}>
        {creating ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}Nouvelle note
      </button>
      <div className="journal-note-list">
        {sorted.map((note) => (
          <div key={note.id} className="journal-note-row" role="button" tabIndex={0}
            onClick={() => selectNote(note.id)}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') selectNote(note.id); }}>
            <span className="journal-note-copy">
              <strong>{note.title}</strong>
              <small>{notePreview(note.content) || 'Note vide'}</small>
              <span className="journal-note-meta">{note.author} · {dateLabel(note.updatedAt)}</span>
            </span>
            {visibilityControl(note)}
            <JournalPopoutLink roomId={roomId} noteId={note.id} onOpenError={() => onNotify?.('Le navigateur a bloqué la fenêtre détachée.')} />
            <ChevronRight size={14} />
          </div>
        ))}
        {sorted.length === 0 && <p className="empty-copy">Aucune note pour le moment. Créez le premier journal de la campagne.</p>}
      </div>
    </div>
    {visibilityModal}
  </>;
}
