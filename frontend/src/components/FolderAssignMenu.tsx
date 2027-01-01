import { useState } from 'react';
import { Check, FolderInput, Folder as FolderIcon } from 'lucide-react';
import type { Folder } from '../types';

interface FolderAssignMenuProps {
  folders: Folder[];
  /** Dossier courant de l'élément (null = sans dossier). */
  currentFolderId: string | null;
  /** Nom de l'élément, pour les libellés d'accessibilité. */
  itemLabel: string;
  onAssign: (folderId: string | null) => void;
}

/**
 * Menu « ranger dans un dossier » du MJ sur une ligne d'élément : choisit le
 * dossier cible ou « Aucun dossier ». Sans dossier disponible, le bouton est
 * masqué par l'appelant.
 */
export default function FolderAssignMenu({ folders, currentFolderId, itemLabel, onAssign }: FolderAssignMenuProps) {
  const [open, setOpen] = useState(false);
  const currentName = folders.find((folder) => folder.id === currentFolderId)?.name ?? null;

  const assign = (folderId: string | null) => {
    setOpen(false);
    if (folderId !== currentFolderId) onAssign(folderId);
  };

  return <div className="folder-assign">
    <button type="button" className="icon-button tiny" aria-haspopup="menu" aria-expanded={open}
      title={currentName ? `Dossier : ${currentName} — cliquer pour changer` : 'Ranger dans un dossier'}
      aria-label={`Ranger ${itemLabel} dans un dossier`}
      onClick={() => setOpen((value) => !value)}>
      <FolderInput size={13} />
    </button>
    {open && <>
      <div className="folder-menu-backdrop" onClick={() => setOpen(false)} />
      <div className="folder-menu" role="menu" aria-label={`Dossier de ${itemLabel}`}>
        <span className="folder-menu-label">Ranger dans…</span>
        <button type="button" role="menuitem" className={currentFolderId === null ? 'active' : ''} onClick={() => assign(null)}>
          {currentFolderId === null ? <Check size={12} /> : <span className="folder-menu-check" />}
          Aucun dossier
        </button>
        {folders.map((folder) => (
          <button type="button" role="menuitem" key={folder.id} className={folder.id === currentFolderId ? 'active' : ''} onClick={() => assign(folder.id)}>
            {folder.id === currentFolderId ? <Check size={12} /> : <span className="folder-menu-check" />}
            <FolderIcon size={12} />
            {folder.name}
          </button>
        ))}
      </div>
    </>}
  </div>;
}
