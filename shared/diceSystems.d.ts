export const MAX_DICE_SYSTEMS: number;
export const MAX_SYSTEM_DICE: number;
export const MAX_SYSTEM_DICE_TOTAL: number;
export const MAX_SYSTEM_FLAGS: number;
export const SYSTEM_TOKEN_PATTERN: RegExp;

export interface DiceSystemDie {
  /** Rôle du dé, référence utilisable dans les formules (ex. « yin »). */
  role: string;
  /** Nombre de dés lancés pour ce rôle (1 à 10). */
  count: number;
  /** Nombre de faces (2 à 1000). */
  sides: number;
  /** 1 = faces 1..N (défaut) ; 0 = faces 0..N-1 (ex. d10 de Qin). */
  min: number;
  /** Couleur 3D du dé (#rrggbb), facultative. */
  color?: string;
  /** Libellé affiché dans le détail du jet, facultatif. */
  label?: string;
}

export interface DiceSystemFlag {
  id: string;
  /** Libellé affiché quand le drapeau est actif. */
  label: string;
  /** Formule sur les rôles : le drapeau est actif si le résultat est non nul. */
  when: string;
}

/** Système de dés déclaratif d'une campagne (saisi par le MJ ou contribué
 *  par un template de fiche associé). */
export interface DiceSystem {
  /** Jeton utilisable dans les formules (ex. « dQin »). */
  id: string;
  label: string;
  dice: DiceSystemDie[];
  /** Formule de résultat sur les rôles (somme des dés de chaque rôle). */
  result: string;
  flags: DiceSystemFlag[];
  /** Provenance en état de salle : saisi par le MJ ou contribué par un template. */
  source?: 'manual' | 'template';
  sourceTemplateId?: string;
  sourceTemplateName?: string;
}

export function validateDiceSystem(raw: unknown, path?: string): DiceSystem;
export function validateDiceSystemList(input: unknown, path?: string): DiceSystem[];
export function sanitizeDiceSystems(input: unknown): DiceSystem[];
