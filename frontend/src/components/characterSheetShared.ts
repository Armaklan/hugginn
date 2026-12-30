import type { Character, User } from '../types';

export type CharacterSheetMode = 'read' | 'edit';

export interface CharacterSheetSharedProps {
  character: Character;
  onClose: () => void;
  onSave: (patch: Partial<Character>) => void | Promise<void>;
  onRoll: (formula: string) => void;
  canEdit: boolean;
  mode: CharacterSheetMode;
  onStartEdit: () => void;
  onExitEdit: () => void;
  canAssign?: boolean;
  assignableUsers?: User[];
  assignableUsersLoading?: boolean;
  onAssignOwner?: (ownerId: string | null) => Promise<void>;
  /** Présent dans la table seulement : la vue détachée ne se détache pas elle-même. */
  roomId?: string;
  onPopoutError?: () => void;
}
