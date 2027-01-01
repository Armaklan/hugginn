import { useState, type DragEvent, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Folder as FolderIcon, Pencil, Trash2, X } from 'lucide-react';
import type { Folder } from '../types';

interface FolderSectionProps<T> {
  folder: Folder;
  items: T[];
  collapsed: boolean;
  onToggle: () => void;
  /** Rend une ligne d'élément (déjà cléée par l'appelant via key). */
  renderItem: (item: T) => ReactNode;
  itemKey: (item: T) => string;
  /** MJ : renommage et suppression du dossier (absents = lecture seule). */
  isGm?: boolean;
  onRename?: (name: string) => Promise<void>;
  onDelete?: () => void;
  emptyLabel?: string;
  /** Drag'n'drop (MJ) : type MIME accepté sur cette cible. */
  dragMimeType?: string;
  /** Vrai quand un drag de rangement est en cours dans le panel. */
  dragActive?: boolean;
  /** Dépôt d'un élément sur ce dossier (ou « sans dossier »). */
  onDropItem?: (itemId: string) => void;
}

/**
 * Section pliable/dépliable d'un dossier dans un panel. Le MJ peut la
 * renommer (saisie inline) ou la supprimer (ses éléments redeviennent « sans
 * dossier ») ; tout le monde peut la plier, réglage local à chaque client.
 */
export default function FolderSection<T>({ folder, items, collapsed, onToggle, renderItem, itemKey, isGm = false, onRename, onDelete, emptyLabel = 'Dossier vide.', dragMimeType, dragActive = false, onDropItem }: FolderSectionProps<T>) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(folder.name);
  const [dragOver, setDragOver] = useState(false);
  const canManage = isGm && Boolean(onRename || onDelete);
  const acceptsDrop = Boolean(dragMimeType && dragActive && onDropItem);

  // Cible de dépôt drag'n'drop : survol surligné, dépôt = rangement dans ce
  // dossier. Les drags étrangers (autre type MIME) sont ignorés.
  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!acceptsDrop || !event.dataTransfer.types.includes(dragMimeType ?? '')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDragOver(true);
  };
  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    // Ignorer les départs vers un enfant de la section (pas de clignotement).
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDragOver(false);
  };
  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!acceptsDrop) return;
    const itemId = event.dataTransfer.getData(dragMimeType ?? '');
    setDragOver(false);
    if (!itemId) return;
    event.preventDefault();
    onDropItem?.(itemId);
  };

  const startRename = () => {
    setName(folder.name);
    setRenaming(true);
  };
  const submitRename = async () => {
    const cleaned = name.trim();
    if (!cleaned || !onRename) return;
    try {
      await onRename(cleaned);
      setRenaming(false);
    } catch {
      /* le parent notifie l'erreur ; la saisie reste ouverte */
    }
  };

  return <section className={'folder-section' + (dragOver ? ' drag-over' : '')} data-folder-id={folder.id}
    onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
    <div className="folder-header">
      <button type="button" className="folder-toggle" onClick={onToggle}
        aria-expanded={!collapsed} aria-label={`${collapsed ? 'Déplier' : 'Plier'} le dossier ${folder.name}`}>
        {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        <FolderIcon size={13} className="folder-icon" />
        <strong>{folder.name}</strong>
        <span className="folder-count">{items.length}</span>
      </button>
      {canManage && !renaming && <div className="folder-actions">
        {onRename && <button type="button" className="icon-button tiny" title="Renommer le dossier" aria-label={`Renommer le dossier ${folder.name}`} onClick={startRename}><Pencil size={12} /></button>}
        {onDelete && <button type="button" className="icon-button tiny" title="Supprimer le dossier (ses éléments redeviennent « sans dossier »)" aria-label={`Supprimer le dossier ${folder.name}`}
          onClick={() => { if (window.confirm(`Supprimer le dossier « ${folder.name} » ? Ses éléments redeviennent « sans dossier ».`)) onDelete(); }}>
          <Trash2 size={12} />
        </button>}
      </div>}
    </div>
    {renaming && <div className="folder-rename-form">
      <input value={name} autoFocus maxLength={60} aria-label={`Nouveau nom du dossier ${folder.name}`}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitRename(); } if (event.key === 'Escape') setRenaming(false); }} />
      <button type="button" className="icon-button tiny" title="Valider le nom" aria-label="Valider le nom du dossier" onClick={() => void submitRename()}><Check size={14} /></button>
      <button type="button" className="icon-button tiny" title="Annuler" aria-label="Annuler le renommage du dossier" onClick={() => setRenaming(false)}><X size={14} /></button>
    </div>}
    {!collapsed && <div className="folder-body">
      {items.map((item) => <div key={itemKey(item)}>{renderItem(item)}</div>)}
      {items.length === 0 && <p className="empty-copy">{emptyLabel}</p>}
    </div>}
  </section>;
}
