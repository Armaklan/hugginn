import { Pencil, Trash2 } from 'lucide-react';
import type { CharacterSheetMode } from './characterSheetShared';
import CharacterPopoutLink from './CharacterPopoutLink';

interface CharacterHeaderActionsProps {
  characterId: string;
  roomId?: string;
  mode: CharacterSheetMode;
  canEdit: boolean;
  busy: boolean;
  onStartEdit: () => void;
  onPopoutError?: () => void;
  /** MJ uniquement : suppression de la fiche, proposée en lecture comme Éditer. */
  canDelete?: boolean;
  onDelete?: () => void;
}

export default function CharacterHeaderActions({ characterId, roomId, mode, canEdit, busy, onStartEdit, onPopoutError, canDelete, onDelete }: CharacterHeaderActionsProps) {
  const popoutRoomId = mode === 'read' && !busy ? roomId : undefined;
  const showEdit = canEdit && mode === 'read';
  const showDelete = Boolean(canDelete && onDelete) && mode === 'read';
  if (!popoutRoomId && !showEdit && !showDelete) return null;
  return <>
    {popoutRoomId && <CharacterPopoutLink roomId={popoutRoomId} characterId={characterId} onOpenError={onPopoutError} />}
    {showEdit && <button
      type="button"
      className="secondary-button compact character-edit-button"
      title="Éditer la fiche"
      disabled={busy}
      onClick={onStartEdit}
    ><Pencil size={14} />Éditer</button>}
    {showDelete && <button
      type="button"
      className="icon-button danger"
      title="Supprimer le personnage"
      aria-label="Supprimer le personnage"
      disabled={busy}
      onClick={onDelete}
    ><Trash2 size={14} /></button>}
  </>;
}
