import { Pencil } from 'lucide-react';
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
}

export default function CharacterHeaderActions({ characterId, roomId, mode, canEdit, busy, onStartEdit, onPopoutError }: CharacterHeaderActionsProps) {
  const popoutRoomId = mode === 'read' && !busy ? roomId : undefined;
  const showEdit = canEdit && mode === 'read';
  if (!popoutRoomId && !showEdit) return null;
  return <>
    {popoutRoomId && <CharacterPopoutLink roomId={popoutRoomId} characterId={characterId} onOpenError={onPopoutError} />}
    {showEdit && <button
      type="button"
      className="secondary-button compact character-edit-button"
      title="Éditer la fiche"
      disabled={busy}
      onClick={onStartEdit}
    ><Pencil size={14} />Éditer</button>}
  </>;
}
