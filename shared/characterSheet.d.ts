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
}
export interface SheetBooleanElement extends SheetElementBase {
  type: 'boolean';
  default: boolean;
}
export interface SheetComputedElement extends SheetElementBase {
  type: 'computed';
  formula: string;
}
export interface SheetResourceElement extends SheetElementBase {
  type: 'resource';
  min: number;
  max: number | { formula: string };
  starts: 'full' | 'empty';
  default?: number;
}
export type SheetColumnElement = SheetTextElement | SheetNumberElement | SheetSelectElement | SheetBooleanElement;
export interface SheetTableElement extends SheetElementBase {
  type: 'table';
  columns: SheetColumnElement[];
  minRows: number;
  maxRows: number;
  default: Array<Record<string, SheetScalar>>;
}
export type SheetElement = SheetTextElement | SheetNumberElement | SheetSelectElement | SheetBooleanElement | SheetComputedElement | SheetResourceElement | SheetTableElement;

export interface SheetSection {
  id: string;
  title: string;
  columns: number;
  gmOnly: boolean;
  elements: SheetElement[];
}
export interface SheetAction {
  id: string;
  label: string;
  expression: string;
  description?: string;
  gmOnly: boolean;
}
export interface SheetSummary {
  name?: string;
  subtitle?: string;
  level?: string;
  hitPoints?: string;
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
}

export type SheetRow = Record<string, SheetScalar>;
export type SheetValue = SheetScalar | { current: number } | SheetRow[];
export type SheetValues = Record<string, SheetValue>;
export interface SheetEvaluation {
  computed: Record<string, number>;
  resources: Record<string, { current: number; min: number; max: number }>;
  resolve(reference: string): number;
}
export interface SheetSummaryValues {
  name: string;
  subtitle: string;
  level: number;
  hp: number;
  maxHp: number;
}

export function validateSheetSchema(input: unknown): CharacterSheet;
export function createInitialValues(schema: CharacterSheet): SheetValues;
export function validateSheetValues(schema: CharacterSheet, input: unknown, options?: { base?: SheetValues; enforceRequired?: boolean }): SheetValues;
export function evaluateSheet(schema: CharacterSheet, values: SheetValues): SheetEvaluation;
export function resolveRollExpression(expression: string, schema: CharacterSheet, values: SheetValues): string;
export function getSheetSummary(schema: CharacterSheet, values: SheetValues): SheetSummaryValues;
export function listSheetElements(schema: CharacterSheet): Array<{ section: SheetSection; element: SheetElement }>;
export function getHiddenElementIds(schema: CharacterSheet): Set<string>;
export function projectSheetData(schema: CharacterSheet, values: SheetValues | null, includeGm: boolean): { schema: CharacterSheet; values: SheetValues };
