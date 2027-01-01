import type { Character, User } from '../types';

export type CharacterSheetMode = 'read' | 'edit';
export type CharacterSheetVariant = 'modal' | 'panel';

/** Délai d'inactivité (ms) avant l'enregistrement automatique d'une saisie en mode édition. */
export const AUTO_SAVE_DEBOUNCE_MS = 1000;

export interface CharacterSheetSharedProps {
  character: Character;
  onClose: () => void;
  onSave: (patch: Partial<Character>) => void | Promise<void>;
  onRoll: (formula: string) => void;
  canEdit: boolean;
  mode: CharacterSheetMode;
  /** La table utilise un panel flottant ; la vue détachée conserve la modale. */
  variant?: CharacterSheetVariant;
  onStartEdit: () => void;
  onExitEdit: () => void;
  canAssign?: boolean;
  assignableUsers?: User[];
  assignableUsersLoading?: boolean;
  onAssignOwner?: (ownerId: string | null) => Promise<void>;
  /** MJ uniquement : suppression de la fiche (bouton corbeille du header en lecture). */
  canDelete?: boolean;
  onDelete?: () => void;
  /** Présent dans la table seulement : la vue détachée ne se détache pas elle-même. */
  roomId?: string;
  onPopoutError?: () => void;
}
