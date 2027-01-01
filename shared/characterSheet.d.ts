import type { DiceSystem } from './diceSystems.js';

export const SHEET_FORMAT: 'hugginn.character-sheet';
export const SHEET_VERSION: 1;

export type SheetScalar = string | number | boolean;
export type SheetElementType = 'text' | 'longtext' | 'number' | 'select' | 'boolean' | 'computed' | 'resource' | 'table';

export interface SheetElementBase {
  id: string;
  label: string;
  type: SheetElementType;
  description?: string;
  required: boolean;
  gmOnly: boolean;
  wide: boolean;
  roll?: string;
}

export interface SheetTextElement extends SheetElementBase {
  type: 'text' | 'longtext';
  maxLength: number;
  default: string;
  placeholder?: string;
}
export interface SheetNumberElement extends SheetElementBase {
  type: 'number';
  min?: number;
  max?: number;
  integer: boolean;
  default: number;
}
export interface SheetSelectOption { value: SheetScalar; label: string }
export interface SheetSelectElement extends SheetElementBase {
  type: 'select';
  options: SheetSelectOption[];
  default: SheetScalar;
  /** Section dont les éléments alimentent les options (value = id de l'élément). */
  optionsFrom?: string;
}
export interface SheetBooleanElement extends SheetElementBase {
  type: 'boolean';
  default: boolean;
}
export interface SheetComputedElement extends SheetElementBase {
  type: 'computed';
  /** Formule arithmétique ; accepte comparaisons (==, !=, <, <=, >, >=), if(cond, a, b) et agrégats de table (tableCountIf/tableSumIf/tableMaxIf sur des références table.colonne). */
  formula: string;
}
export interface SheetResourceElement extends SheetElementBase {
  type: 'resource';
  min: number;
  /** Absent = ressource sans maximum, affichée comme un simple score. */
  max?: number | { formula: string };
  starts: 'full' | 'empty';
  default?: number;
  /** Couleur de la jauge (#rgb ou #rrggbb) ; affectation auto si absente. */
  color?: string;
}
export type SheetColumnElement = (SheetTextElement | SheetNumberElement | SheetSelectElement | SheetBooleanElement) & {
  /** Colonne masquée dans la ligne principale et affichée dans son détail dépliable. */
  detail?: boolean;
};
export interface SheetTableRoll {
  label: string;
  /** Expression avec références {colonne} résolues sur la valeur de la ligne. */
  expression: string;
}
export interface SheetTableElement extends Omit<SheetElementBase, 'roll'> {
  type: 'table';
  columns: SheetColumnElement[];
  minRows: number;
  maxRows: number;
  default: Array<Record<string, SheetScalar>>;
  /** Bouton de jet de dés affiché en fin de chaque ligne. */
  roll?: SheetTableRoll;
}
export type SheetElement = SheetTextElement | SheetNumberElement | SheetSelectElement | SheetBooleanElement | SheetComputedElement | SheetResourceElement | SheetTableElement;

export interface SheetSection {
  id: string;
  title: string;
  columns: number;
  gmOnly: boolean;
  elements: SheetElement[];
  /** Libellé de l'onglet regroupant la section ; absent = pas d'onglet déclaré. */
  tab?: string;
}
/** Paramètre d'action demandé dans une modale avant le jet (text, number, select ou boolean). */
export type SheetParamElement = SheetTextElement | SheetNumberElement | SheetSelectElement | SheetBooleanElement;
export interface SheetAction {
  id: string;
  label: string;
  expression: string;
  description?: string;
  gmOnly: boolean;
  /** Paramètres saisis dans une modale avant le jet ; absents = jet immédiat. */
  params?: SheetParamElement[];
}
export interface SheetStateModifier {
  /** Identifiant de l'élément ciblé (number, select, boolean, computed ou resource). */
  target: string;
  /** Delta ajouté à la valeur résolue de la cible tant que l'état est actif. */
  delta: number;
}
export interface SheetState {
  id: string;
  label: string;
  description?: string;
  modifiers: SheetStateModifier[];
}
export interface SheetSummary {
  name?: string;
  subtitle?: string;
  level?: string;
  hitPoints?: string;
  /** Ressources affichées dans l'en-tête de la fiche (barre de résumé). */
  resources?: string[];
}
export interface CharacterSheet {
  format: typeof SHEET_FORMAT;
  version: typeof SHEET_VERSION;
  id: string;
  name: string;
  description?: string;
  authors?: string[];
  summary?: SheetSummary;
  sections: SheetSection[];
  actions: SheetAction[];
  /** États applicablables sur un personnage (absent des anciens snapshots). */
  states?: SheetState[];
  /** Systèmes de dés contribués à la campagne quand le template y est associé. */
  diceSystems?: DiceSystem[];
}

export type SheetRow = Record<string, SheetScalar>;
export type SheetValue = SheetScalar | { current: number } | SheetRow[];
export type SheetValues = Record<string, SheetValue>;
export interface SheetEvaluation {
  computed: Record<string, number>;
  /** max null = ressource sans maximum (score seul). */
  resources: Record<string, { current: number; min: number; max: number | null }>;
  resolve(reference: string): number;
}
export interface SheetSummaryResource {
  id: string;
  label: string;
  /** Couleur de jauge : template ou affectation automatique. */
  color: string;
  current: number;
  min: number;
  /** null = ressource sans maximum (score seul). */
  max: number | null;
}
export interface SheetSummaryValues {
  name: string;
  subtitle: string;
  level: number;
  hp: number;
  maxHp: number;
  resources: SheetSummaryResource[];
}

export function validateSheetSchema(input: unknown): CharacterSheet;
export function createInitialValues(schema: CharacterSheet): SheetValues;
export function validateSheetValues(schema: CharacterSheet, input: unknown, options?: { base?: SheetValues; enforceRequired?: boolean }): SheetValues;
/** Migre des valeurs vers un nouveau schéma : conserve les valeurs compatibles, défaut sinon. */
export function migrateSheetValues(values: SheetValues | null, schema: CharacterSheet): SheetValues;
/** activeStates : identifiants des états actifs dont les modificateurs s'appliquent. */
export function evaluateSheet(schema: CharacterSheet, values: SheetValues, activeStates?: string[]): SheetEvaluation;
export function resolveRollExpression(expression: string, schema: CharacterSheet, values: SheetValues, activeStates?: string[]): string;
export function resolveTableRowRoll(expression: string, table: SheetTableElement, row: SheetRow | null, schema: CharacterSheet, values: SheetValues, activeStates?: string[]): string;
/** Résout le jet d'une action avec les valeurs de ses paramètres (modale). */
export function resolveActionRoll(action: SheetAction, paramValues: Record<string, SheetScalar> | null, schema: CharacterSheet, values: SheetValues, activeStates?: string[]): string;
/** Valide les valeurs des paramètres d'une action (défaut si absent). */
export function validateActionParams(action: SheetAction, input: unknown): Record<string, SheetScalar>;
/** Valide une liste d'états actifs ; en non strict, ignore les ids inconnus (migration). */
export function normalizeActiveStates(schema: CharacterSheet, input: unknown, options?: { strict?: boolean }): string[];
export function getSheetSummary(schema: CharacterSheet, values: SheetValues, activeStates?: string[]): SheetSummaryValues;
export function listSheetElements(schema: CharacterSheet): Array<{ section: SheetSection; element: SheetElement }>;
export const RESOURCE_COLORS: string[];
export function getResourceColors(schema: CharacterSheet): Record<string, string>;
export function getHiddenElementIds(schema: CharacterSheet): Set<string>;
export function projectSheetData(schema: CharacterSheet, values: SheetValues | null, includeGm: boolean): { schema: CharacterSheet; values: SheetValues };
