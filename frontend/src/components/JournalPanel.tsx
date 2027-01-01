import { Suspense, lazy, useEffect, useState, type DragEvent } from 'react';
import { Check, ChevronRight, FolderPlus, Globe, LoaderCircle, Lock, Plus, X } from 'lucide-react';
import type { Folder, JournalNote, User } from '../types';
import type { NotePayload } from '../api';
import { notePreview } from '../journalPreview';
import { dragMimeForKind, folderIdByItemId, groupByFolders, unfiledFolder, UNFILED_FOLDER_ID, type FolderActions } from '../folders';
import { useCollapsedFolders } from '../useCollapsedFolders';
import JournalPopoutLink from './JournalPopoutLink';
import NoteVisibilityModal, { type NoteVisibilityPatch } from './NoteVisibilityModal';
import FolderSection from './FolderSection';
import FolderAssignMenu from './FolderAssignMenu';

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
  /** Dossiers de journal de la campagne (gérés par le MJ). */
  folders?: Folder[];
  /** MJ : gestion des dossiers de journal (absent = lecture seule). */
  folderActions?: FolderActions;
}

const dateLabel = (value: string) => new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const byUpdatedDesc = (a: JournalNote, b: JournalNote) => b.updatedAt.localeCompare(a.updatedAt);

export default function JournalPanel({ roomId, notes, userName, userColor, onCreateNote, selectedNoteId, onSelectNote, onSave, onDelete, onNotify, isGm = false, members = [], currentUserId, onSaveVisibility, folders = [], folderActions }: JournalPanelProps) {
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const selectedId = selectedNoteId === undefined ? internalSelectedId : selectedNoteId;
  const selectNote = (id: string | null) => {
    if (onSelectNote) onSelectNote(id);
    else setInternalSelectedId(id);
  };
  const [createdNote, setCreatedNote] = useState<JournalNote | null>(null);
  const [creating, setCreating] = useState(false);
  const [visibilityNoteId, setVisibilityNoteId] = useState<string | null>(null);
  const canManageVisibility = isGm && Boolean(onSaveVisibility);
  const canManageFolders = isGm && Boolean(folderActions);
  // Les notes liées à une carte du tableau (kind 'card') ne poluient pas le journal.
  const sorted = notes.filter((note) => note.kind !== 'card').slice().sort(byUpdatedDesc);
  const { groups, unfiled } = groupByFolders(sorted, folders);
  // Dans chaque dossier, les notes restent triées par dernière modification.
  const sortedGroups = groups.map((group) => ({ ...group, items: group.items.slice().sort(byUpdatedDesc) }));
  const folderOf = folderIdByItemId(folders);
  const { collapsedIds, toggle } = useCollapsedFolders(roomId, 'journal');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragMime = dragMimeForKind('journal');
  const selected = notes.find((note) => note.id === selectedId)
    || (createdNote && createdNote.id === selectedId ? createdNote : null);
  const visibilityNote = notes.find((note) => note.id === visibilityNoteId) || null;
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

  const submitCreateFolder = async () => {
    const name = folderName.trim();
    if (!name || !folderActions) return;
    try {
      await folderActions.onCreate(name);
      setFolderName('');
      setCreatingFolder(false);
    } catch {
      /* le parent notifie l'erreur ; la saisie reste ouverte */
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

  /** Ligne de note : ouverture au clic, visibilité, détachement, et pour le MJ
   *  glisser-déposer + menu de rangement. */
  const renderNote = (note: JournalNote) => <div
    className={'journal-note-item' + (draggingId === note.id ? ' dragging' : '')}
    data-item-id={note.id}
    draggable={canManageFolders}
    onDragStart={(event: DragEvent<HTMLDivElement>) => {
      if (!canManageFolders) return;
      event.dataTransfer.setData(dragMime, note.id);
      event.dataTransfer.effectAllowed = 'move';
      setDraggingId(note.id);
    }}
    onDragEnd={() => setDraggingId(null)}
  >
    <div className="journal-note-row" role="button" tabIndex={0}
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
    {canManageFolders && folders.length > 0 && <FolderAssignMenu
      folders={folders}
      currentFolderId={folderOf.get(note.id) ?? null}
      itemLabel={note.title}
      onAssign={(folderId) => { void folderActions?.onAssign(note.id, folderId); }}
    />}
  </div>;

  /** Dépôt sur un dossier : range la note ; sur « Sans dossier » : la retire. */
  const dropProps = (folderId: string | null) => canManageFolders && folderActions ? {
    dragMimeType: dragMime,
    dragActive: draggingId !== null,
    onDropItem: (itemId: string) => { void folderActions.onAssign(itemId, folderId); },
  } : {};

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
      <div className="journal-panel-actions">
        <button className="primary-button compact journal-new" onClick={createNote} disabled={creating}>
          {creating ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}Nouvelle note
        </button>
        {canManageFolders && <button type="button" className="icon-button tiny" title="Nouveau dossier" aria-label="Nouveau dossier de journal"
          onClick={() => { setFolderName(''); setCreatingFolder((value) => !value); }}><FolderPlus size={14} /></button>}
      </div>
      {creatingFolder && <div className="folder-create-form">
        <input value={folderName} autoFocus maxLength={60} placeholder="Nom du dossier…" aria-label="Nom du nouveau dossier de journal"
          onChange={(event) => setFolderName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitCreateFolder(); } if (event.key === 'Escape') setCreatingFolder(false); }} />
        <button type="button" className="icon-button tiny" title="Créer le dossier" aria-label="Créer le dossier de journal" onClick={() => void submitCreateFolder()}><Check size={14} /></button>
        <button type="button" className="icon-button tiny" title="Annuler" aria-label="Annuler la création du dossier" onClick={() => setCreatingFolder(false)}><X size={14} /></button>
      </div>}
      {folders.length === 0 ? (
        <div className="journal-note-list">{sorted.map((note) => <div key={note.id}>{renderNote(note)}</div>)}</div>
      ) : (
        <div className="journal-note-list">
          {sortedGroups.map(({ folder, items }) => <FolderSection
            key={folder.id}
            folder={folder}
            items={items}
            itemKey={(note) => note.id}
            collapsed={collapsedIds.includes(folder.id)}
            onToggle={() => toggle(folder.id)}
            renderItem={renderNote}
            isGm={canManageFolders}
            onRename={folderActions ? (name) => folderActions.onRename(folder.id, name) : undefined}
            onDelete={folderActions ? () => { void folderActions.onDelete(folder.id); } : undefined}
            emptyLabel="Dossier vide : rangez des notes ici."
            {...dropProps(folder.id)}
          />)}
          {unfiled.length > 0 && <FolderSection
            folder={unfiledFolder()}
            items={unfiled}
            itemKey={(note) => note.id}
            collapsed={collapsedIds.includes(UNFILED_FOLDER_ID)}
            onToggle={() => toggle(UNFILED_FOLDER_ID)}
            renderItem={renderNote}
            {...dropProps(null)}
          />}
        </div>
      )}
      {sorted.length === 0 && <p className="empty-copy">Aucune note pour le moment. Créez le premier journal de la campagne.</p>}
    </div>
    {visibilityModal}
  </>;
}
