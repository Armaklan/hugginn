import { useState } from 'react';
import { ArrowLeft, BookOpen, ChevronRight, Plus, Save, Trash2 } from 'lucide-react';
import type { JournalNote } from '../types';
import type { NotePayload } from '../api';

interface JournalPanelProps {
  notes: JournalNote[];
  onSave: (note: NotePayload) => void;
  onDelete: (id: string) => void;
}

const dateLabel = (value: string) => new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

function NoteEditor({ note, onBack, onSave, onDelete }: { note: JournalNote | null; onBack: () => void; onSave: (note: NotePayload) => void; onDelete: (id: string) => void }) {
  const [title, setTitle] = useState(note?.title || '');
  const [content, setContent] = useState(note?.content || '');
  const submit = () => {
    if (!title.trim() && !content.trim()) return;
    onSave({ id: note?.id, title: title.trim(), content });
    onBack();
  };
  return (
    <div className="note-editor">
      <button className="note-editor-back" onClick={onBack}><ArrowLeft size={13} />Toutes les notes</button>
      <input
        className="note-editor-title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Titre de la note…"
        aria-label="Titre de la note"
        maxLength={120}
      />
      <textarea
        className="note-editor-content"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        placeholder="Écrivez ici… le bloc-note est partagé avec toute la table."
        aria-label="Contenu de la note"
      />
      <div className="note-editor-footer">
        {note ? <button className="icon-button tiny note-delete" title="Supprimer la note" onClick={() => { if (window.confirm(`Supprimer « ${note.title} » ?`)) { onDelete(note.id); onBack(); } }}><Trash2 size={14} /></button> : <span />}
        <span className="note-editor-hint">{note ? `Modifiée le ${dateLabel(note.updatedAt)}` : 'Nouvelle note partagée'}</span>
        <button className="primary-button compact" onClick={submit} disabled={!title.trim() && !content.trim()}><Save size={14} />Enregistrer</button>
      </div>
    </div>
  );
}

export default function JournalPanel({ notes, onSave, onDelete }: JournalPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const selected = notes.find((note) => note.id === selectedId) || null;
  const sorted = notes.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  if (creating || selected) {
    return <NoteEditor key={selected?.id || 'new'} note={selected} onBack={() => { setSelectedId(null); setCreating(false); }} onSave={onSave} onDelete={onDelete} />;
  }

  return (
    <div className="journal-panel">
      <button className="primary-button compact journal-new" onClick={() => setCreating(true)}><Plus size={14} />Nouvelle note</button>
      <p className="journal-panel-hint"><BookOpen size={12} />Blocs-notes collaboratifs, visibles et modifiables par toute la table.</p>
      <div className="journal-note-list">
        {sorted.map((note) => (
          <button key={note.id} className="journal-note-row" onClick={() => setSelectedId(note.id)}>
            <span className="journal-note-copy">
              <strong>{note.title}</strong>
              <small>{note.content.slice(0, 80) || 'Note vide'}</small>
              <span className="journal-note-meta">{note.author} · {dateLabel(note.updatedAt)}</span>
            </span>
            <ChevronRight size={14} />
          </button>
        ))}
        {sorted.length === 0 && <p className="empty-copy">Aucune note pour le moment. Créez le premier bloc-note de la campagne.</p>}
      </div>
    </div>
  );
}
