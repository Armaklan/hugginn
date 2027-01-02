import { listSheetElements, type SheetElement } from '../../shared/characterSheet.js';
import type { Character, RoomState, User } from './types';

/** Erreur rejetée quand l'utilisateur annule une modale de saisie d'une macro :
 *  l'exécution s'interrompt silencieusement (notification « annulée »). */
export class MacroCancelledError extends Error {
  constructor() {
    super('Macro annulée par l’utilisateur');
    this.name = 'MacroCancelledError';
  }
}

/** Demandes de saisie qu'une macro peut adresser à l'interface (modales). */
export type MacroPromptRequest =
  | { kind: 'characters'; title: string; description?: string }
  | { kind: 'number'; title: string; label?: string; defaultValue?: number; min?: number; max?: number }
  | { kind: 'text'; title: string; label?: string; defaultValue?: string; placeholder?: string }
  | { kind: 'confirm'; title: string; message?: string; confirmLabel?: string };

/** Dépendances fournie par l'application hôte (HugginnApp) au runtime. */
export interface MacroApiDeps {
  getRoom: () => RoomState | null;
  getUser: () => User;
  /** Même chemin que l'édition de fiche : optimiste local puis PATCH validé par le serveur. */
  updateCharacter: (id: string, patch: Partial<Character>) => Promise<void>;
  roll: (formula: string) => void;
  sendChat: (text: string) => void;
  notify: (message: string, kind?: 'success' | 'info' | 'error') => void;
  requestPrompt: (request: MacroPromptRequest) => Promise<unknown>;
}

/** API exposée au code des macros (documentée dans le guide des macros). */
export interface MacroApi {
  /** Utilisateur courant (le MJ qui exécute la macro). */
  readonly user: User;
  /** Copie de l'état courant de la salle (lecture seule par convention). */
  getRoom(): RoomState | null;
  getCharacters(): Character[];
  getCharacter(id: string): Character | undefined;
  /** Patch libre d'une fiche, validé par le serveur (values, status, avatar…). */
  updateCharacter(id: string, patch: Partial<Character>): Promise<void>;
  /** Affecte la valeur d'un champ de fiche (number, text, select, boolean, resource). */
  setValue(id: string, fieldId: string, value: unknown): Promise<void>;
  /** Ajoute delta à un champ « number » ; retourne la nouvelle valeur (avant bornage serveur). */
  addValue(id: string, fieldId: string, delta: number): Promise<number>;
  /** Ajoute delta au courant d'une « resource » ; retourne le nouveau courant (avant bornage serveur). */
  addResource(id: string, resourceId: string, delta: number): Promise<number>;
  /** Modale de sélection multiple ; annuler interrompt la macro (MacroCancelledError). */
  selectCharacters(options?: { title?: string; description?: string }): Promise<Character[]>;
  promptNumber(options?: { title?: string; label?: string; defaultValue?: number; min?: number; max?: number }): Promise<number>;
  promptText(options?: { title?: string; label?: string; defaultValue?: string; placeholder?: string }): Promise<string>;
  /** Modale oui/non : annuler ou fermer répond false. */
  confirm(options?: { title?: string; message?: string; confirmLabel?: string }): Promise<boolean>;
  notify(message: string, kind?: 'success' | 'info' | 'error'): void;
  roll(formula: string): void;
  sendChat(text: string): void;
  log(...args: unknown[]): void;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function findFieldElement(character: Character, fieldId: string): SheetElement {
  if (!character.sheet) {
    throw new Error(`« ${character.name} » utilise une fiche historique sans champs dynamiques.`);
  }
  const found = listSheetElements(character.sheet).find(({ element }) => element.id === fieldId)?.element;
  if (!found) throw new Error(`Le champ « ${fieldId} » n’existe pas sur la fiche de ${character.name}.`);
  if (found.type === 'computed') throw new Error(`Le champ « ${fieldId} » de ${character.name} est calculé automatiquement.`);
  if (found.type === 'table') throw new Error(`Le champ « ${fieldId} » de ${character.name} est un tableau : modifiez-le via updateCharacter.`);
  return found;
}

function requireCharacter(room: RoomState | null, id: string): Character {
  const character = room?.characters.find((entry) => entry.id === id);
  if (!character) throw new Error(`Personnage introuvable (${id}).`);
  return character;
}

function resourceCurrent(value: unknown): number {
  if (value && typeof value === 'object' && 'current' in value) {
    const current = Number((value as { current: unknown }).current);
    if (Number.isFinite(current)) return current;
  }
  return 0;
}

export function createMacroApi(deps: MacroApiDeps): MacroApi {
  const setValue = async (id: string, fieldId: string, value: unknown): Promise<void> => {
    const character = requireCharacter(deps.getRoom(), id);
    const element = findFieldElement(character, fieldId);
    const normalized = element.type === 'resource' && typeof value === 'number' ? { current: value } : value;
    await deps.updateCharacter(id, { values: { [fieldId]: normalized } as Character['values'] });
  };

  return {
    get user() { return deps.getUser(); },

    getRoom: () => {
      const room = deps.getRoom();
      return room ? clone(room) : null;
    },
    getCharacters: () => clone(deps.getRoom()?.characters ?? []),
    getCharacter: (id) => {
      const character = deps.getRoom()?.characters.find((entry) => entry.id === id);
      return character ? clone(character) : undefined;
    },

    updateCharacter: async (id, patch) => {
      if (!id) throw new Error('Identifiant de personnage requis.');
      await deps.updateCharacter(id, patch);
    },
    setValue,

    addValue: async (id, fieldId, delta) => {
      if (!Number.isFinite(delta)) throw new Error('delta doit être un nombre fini.');
      const character = requireCharacter(deps.getRoom(), id);
      const element = findFieldElement(character, fieldId);
      if (element.type === 'resource') throw new Error(`« ${fieldId} » est une ressource : utilisez addResource.`);
      if (element.type !== 'number') throw new Error(`« ${fieldId} » n’est pas un champ nombre sur la fiche de ${character.name}.`);
      const current = character.values?.[fieldId];
      const base = typeof current === 'number' ? current : 0;
      const next = base + delta;
      await setValue(id, fieldId, next);
      return next;
    },

    addResource: async (id, resourceId, delta) => {
      if (!Number.isFinite(delta)) throw new Error('delta doit être un nombre fini.');
      const character = requireCharacter(deps.getRoom(), id);
      const element = findFieldElement(character, resourceId);
      if (element.type !== 'resource') throw new Error(`« ${resourceId} » n’est pas une ressource sur la fiche de ${character.name}.`);
      const next = resourceCurrent(character.values?.[resourceId]) + delta;
      await setValue(id, resourceId, { current: next });
      return next;
    },

    selectCharacters: async (options = {}) => {
      const ids = await deps.requestPrompt({
        kind: 'characters',
        title: options.title ?? 'Sélectionner des personnages',
        description: options.description,
      });
      if (!Array.isArray(ids)) throw new Error('Sélection de personnages invalide.');
      const room = deps.getRoom();
      return ids
        .map((id) => room?.characters.find((entry) => entry.id === id))
        .filter((character): character is Character => Boolean(character))
        .map((character) => clone(character));
    },

    promptNumber: async (options = {}) => {
      const value = await deps.requestPrompt({
        kind: 'number',
        title: options.title ?? 'Saisir un nombre',
        label: options.label,
        defaultValue: options.defaultValue,
        min: options.min,
        max: options.max,
      });
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Nombre invalide.');
      return value;
    },

    promptText: async (options = {}) => {
      const value = await deps.requestPrompt({
        kind: 'text',
        title: options.title ?? 'Saisir un texte',
        label: options.label,
        defaultValue: options.defaultValue,
        placeholder: options.placeholder,
      });
      return String(value ?? '');
    },

    confirm: async (options = {}) => {
      const value = await deps.requestPrompt({
        kind: 'confirm',
        title: options.title ?? 'Confirmer',
        message: options.message,
        confirmLabel: options.confirmLabel,
      });
      return value === true;
    },

    notify: (message, kind = 'info') => deps.notify(String(message), kind),
    roll: (formula) => {
      const trimmed = String(formula).trim();
      if (!trimmed) throw new Error('Formule de dés vide.');
      deps.roll(trimmed);
    },
    sendChat: (text) => {
      const trimmed = String(text).trim();
      if (!trimmed) throw new Error('Message vide.');
      deps.sendChat(trimmed);
    },
    log: (...args) => console.log('[Macro]', ...args),
  };
}

/** Exécute le code d'une macro : le code est le corps d'une fonction async qui
 *  reçoit `api`. Une valeur de retour string est affichée en notification par
 *  l'appellant. Les erreurs de syntaxe sont signalées explicitement ; les
 *  erreurs d'exécution et MacroCancelledError propagées à l'appellant. */
export async function executeMacro(code: string, api: MacroApi): Promise<unknown> {
  let factory: (api: MacroApi) => Promise<unknown>;
  try {
    factory = new Function('api', `"use strict";\nreturn (async () => {\n${code}\n})();`) as (api: MacroApi) => Promise<unknown>;
  } catch (error) {
    throw new Error(`Erreur de syntaxe : ${error instanceof Error ? error.message : String(error)}`);
  }
  return factory(api);
}
