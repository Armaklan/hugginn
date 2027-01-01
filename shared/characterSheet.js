import { evaluateFormula } from './formula.js';
import { validateDiceSystemList } from './diceSystems.js';

export const SHEET_FORMAT = 'hugginn.character-sheet';
export const SHEET_VERSION = 1;

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SCALAR_TYPES = new Set(['text', 'longtext', 'number', 'select', 'boolean']);
const COLUMN_TYPES = new Set(['text', 'longtext', 'number', 'select', 'boolean']);

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function fail(path, message) {
  const error = new Error(`${path} : ${message}`);
  error.status = 400;
  throw error;
}

function object(value, path) {
  if (!isObject(value)) fail(path, 'objet JSON attendu');
  return value;
}

function string(value, path, { max = 500, allowEmpty = false } = {}) {
  if (typeof value !== 'string') fail(path, 'chaîne de caractères attendue');
  if (value.length > max) fail(path, `${max} caractères maximum`);
  if (!allowEmpty && !value.trim()) fail(path, 'valeur requise');
  return value;
}

function finite(value, path) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'nombre fini attendu');
  return value;
}

function integer(value, path, min = 0, max = Number.MAX_SAFE_INTEGER) {
  finite(value, path);
  if (!Number.isInteger(value) || value < min || value > max) fail(path, `entier entre ${min} et ${max} attendu`);
  return value;
}

function boolean(value, path, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(path, 'booléen attendu');
  return value;
}

function identifier(value, path) {
  const id = string(value, path, { max: 64 });
  if (!ID_PATTERN.test(id)) fail(path, 'identifiant invalide (lettre initiale, puis lettres, chiffres, _ ou -)');
  return id;
}

function common(raw, path) {
  const result = {
    id: identifier(raw.id, `${path}.id`),
    label: string(raw.label, `${path}.label`, { max: 120 }),
    type: string(raw.type, `${path}.type`, { max: 30 }),
    required: boolean(raw.required, `${path}.required`),
    gmOnly: boolean(raw.gmOnly, `${path}.gmOnly`),
    wide: boolean(raw.wide, `${path}.wide`),
  };
  if (raw.description !== undefined) result.description = string(raw.description, `${path}.description`, { max: 500, allowEmpty: true });
  // Le roll d'une table est un objet { label, expression } : il est traité
  // dans normalizeElement, pas ici.
  if (raw.roll !== undefined && typeof raw.roll === 'string') result.roll = string(raw.roll, `${path}.roll`, { max: 500 });
  return result;
}

function scalarValue(element, value, path, enforceRequired = false) {
  if (element.type === 'text' || element.type === 'longtext') {
    string(value, path, { max: element.maxLength, allowEmpty: true });
    if (enforceRequired && element.required && !value.trim()) fail(path, 'ce champ est requis');
    return value;
  }
  if (element.type === 'number') {
    finite(value, path);
    if (element.integer && !Number.isInteger(value)) fail(path, 'nombre entier attendu');
    if (element.min !== undefined && value < element.min) fail(path, `minimum ${element.min}`);
    if (element.max !== undefined && value > element.max) fail(path, `maximum ${element.max}`);
    return value;
  }
  if (element.type === 'select') {
    if (!['string', 'number', 'boolean'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) {
      fail(path, 'valeur scalaire attendue');
    }
    // optionsFrom pas encore résolu (options vides) : la validation contre les
    // options est différée à resolveOptionsFrom. On exige une chaîne (id d'élément).
    if (element.optionsFrom && element.options.length === 0) {
      if (typeof value !== 'string') fail(path, 'chaîne attendue pour un select à optionsFrom');
      return value;
    }
    if (!element.options.some((option) => option.value === value)) fail(path, 'cette valeur ne figure pas dans les options');
    return value;
  }
  if (element.type === 'boolean') {
    if (typeof value !== 'boolean') fail(path, 'booléen attendu');
    return value;
  }
  fail(path, `type ${element.type} non scalaire`);
}

function tableRow(element, row, path, enforceRequired = false) {
  object(row, path);
  const result = {};
  for (const column of element.columns) {
    const value = hasOwn(row, column.id) ? row[column.id] : column.default;
    result[column.id] = scalarValue(column, value, `${path}.${column.id}`, enforceRequired);
  }
  return result;
}

function normalizeElement(input, path, column = false) {
  const raw = object(input, path);
  const base = common(raw, path);
  if (raw.detail !== undefined) {
    if (!column) fail(`${path}.detail`, 'réservé aux colonnes des tables');
    base.detail = boolean(raw.detail, `${path}.detail`);
  }
  if (column && (!COLUMN_TYPES.has(base.type) || raw.gmOnly || raw.roll || raw.wide)) {
    fail(path, 'colonne invalide (text, longtext, number, select ou boolean uniquement)');
  }
  if (raw.roll !== undefined && typeof raw.roll !== 'string' && base.type !== 'table') {
    fail(`${path}.roll`, 'le roll objet { label, expression } est réservé aux tables');
  }
  if (raw.color !== undefined && base.type !== 'resource') {
    fail(`${path}.color`, 'couleur réservée aux ressources');
  }
  if (base.type === 'text' || base.type === 'longtext') {
    const maxLength = raw.maxLength === undefined ? (base.type === 'text' ? 500 : 20000) : integer(raw.maxLength, `${path}.maxLength`, 1, base.type === 'text' ? 5000 : 100000);
    const value = raw.default === undefined ? '' : raw.default;
    scalarValue({ ...base, maxLength }, value, `${path}.default`);
    return {
      ...base,
      maxLength,
      default: value,
      ...(raw.placeholder !== undefined ? { placeholder: string(raw.placeholder, `${path}.placeholder`, { max: 200, allowEmpty: true }) } : {}),
    };
  }
  if (base.type === 'number') {
    const min = raw.min === undefined ? undefined : finite(raw.min, `${path}.min`);
    const max = raw.max === undefined ? undefined : finite(raw.max, `${path}.max`);
    if (min !== undefined && max !== undefined && min > max) fail(path, 'min ne peut pas dépasser max');
    const element = { ...base, integer: boolean(raw.integer, `${path}.integer`), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
    const value = raw.default === undefined ? (min ?? 0) : raw.default;
    element.default = scalarValue(element, value, `${path}.default`);
    return element;
  }
  if (base.type === 'select') {
    // optionsFrom : les options sont dérivées des éléments d'une section.
    // La résolution en options concrètes a lieu dans validateSheetSchema,
    // après l'analyse de toutes les sections. Si options est aussi présent
    // (schéma déjà normalisé re-validé), optionsFrom prend precedence :
    // les options seront reconstruites à l'identique par resolveOptionsFrom.
    if (raw.optionsFrom !== undefined) {
      const optionsFrom = identifier(raw.optionsFrom, `${path}.optionsFrom`);
      const defaultValue = raw.default === undefined ? undefined : string(raw.default, `${path}.default`, { max: 200, allowEmpty: true });
      return { ...base, optionsFrom, options: [], default: defaultValue ?? '' };
    }
    if (!Array.isArray(raw.options) || raw.options.length < 1 || raw.options.length > 100) fail(`${path}.options`, 'entre 1 et 100 options attendues');
    const keys = new Set();
    const options = raw.options.map((option, index) => {
      const optionPath = `${path}.options[${index}]`;
      const normalized = isObject(option) ? option : { value: option, label: String(option) };
      const value = normalized.value;
      if (!['string', 'number', 'boolean'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) fail(`${optionPath}.value`, 'string, number ou boolean attendu');
      if (typeof value === 'string') string(value, `${optionPath}.value`, { max: 200, allowEmpty: true });
      const label = string(normalized.label, `${optionPath}.label`, { max: 120 });
      const key = `${typeof value}:${String(value)}`;
      if (keys.has(key)) fail(optionPath, 'valeur d’option dupliquée');
      keys.add(key);
      return { value, label };
    });
    const element = { ...base, options };
    const value = raw.default === undefined ? options[0].value : raw.default;
    element.default = scalarValue(element, value, `${path}.default`);
    return element;
  }
  if (base.type === 'boolean') {
    return { ...base, default: boolean(raw.default, `${path}.default`) };
  }
  if (column) fail(path, 'type de colonne non pris en charge');
  if (base.type === 'computed') {
    return { ...base, formula: string(raw.formula, `${path}.formula`, { max: 500 }) };
  }
  if (base.type === 'resource') {
    const min = raw.min === undefined ? 0 : finite(raw.min, `${path}.min`);
    // max omis (ou null) : ressource sans maximum, affichée comme un simple
    // score (jetons, points d'action…) — pas de jauge ni de plafond.
    let max;
    if (raw.max === undefined || raw.max === null) max = undefined;
    else if (typeof raw.max === 'number') max = finite(raw.max, `${path}.max`);
    else if (isObject(raw.max)) max = { formula: string(raw.max.formula, `${path}.max.formula`, { max: 500 }) };
    else fail(`${path}.max`, 'nombre, { formula } ou absent attendu');
    if (typeof max === 'number' && max < min) fail(`${path}.max`, 'max ne peut pas être inférieur à min');
    // Sans maximum, « full » n'a pas de sens : départ vide (min) par défaut.
    const starts = raw.starts === undefined ? (max === undefined ? 'empty' : 'full') : string(raw.starts, `${path}.starts`, { max: 10 });
    if (!['full', 'empty'].includes(starts)) fail(`${path}.starts`, 'full ou empty attendu');
    if (starts === 'full' && max === undefined) fail(`${path}.starts`, 'starts « full » nécessite un maximum');
    const element = { ...base, min, ...(max !== undefined ? { max } : {}), starts };
    if (raw.color !== undefined) {
      const color = string(raw.color, `${path}.color`, { max: 9 });
      if (!RESOURCE_COLOR_PATTERN.test(color)) fail(`${path}.color`, 'couleur hexadécimale attendue (#rgb ou #rrggbb)');
      element.color = color;
    }
    if (raw.default !== undefined) {
      element.default = finite(raw.default, `${path}.default`);
      if (element.default < min || (typeof max === 'number' && element.default > max)) fail(`${path}.default`, 'valeur hors des limites de la ressource');
    }
    return element;
  }
  if (base.type === 'table') {
    if (!Array.isArray(raw.columns) || raw.columns.length < 1 || raw.columns.length > 30) fail(`${path}.columns`, 'entre 1 et 30 colonnes attendues');
    const ids = new Set();
    const columns = raw.columns.map((entry, index) => {
      const normalized = normalizeElement(entry, `${path}.columns[${index}]`, true);
      if (ids.has(normalized.id)) fail(`${path}.columns[${index}].id`, 'identifiant de colonne dupliqué');
      ids.add(normalized.id);
      return normalized;
    });
    const minRows = raw.minRows === undefined ? 0 : integer(raw.minRows, `${path}.minRows`, 0, 500);
    const maxRows = raw.maxRows === undefined ? 100 : integer(raw.maxRows, `${path}.maxRows`, minRows, 500);
    // Jet de dés par ligne : bouton affiché en fin de ligne, expression résolue
    // avec les valeurs de la ligne (les select à optionsFrom résolvent l'élément visé).
    let tableRoll;
    if (raw.roll !== undefined) {
      const rollRaw = object(raw.roll, `${path}.roll`);
      tableRoll = {
        label: string(rollRaw.label, `${path}.roll.label`, { max: 120 }),
        expression: string(rollRaw.expression, `${path}.roll.expression`, { max: 500 }),
      };
    }
    const element = { ...base, columns, minRows, maxRows, default: [], ...(tableRoll ? { roll: tableRoll } : {}) };
    const rows = raw.default === undefined ? Array.from({ length: minRows }, () => ({})) : raw.default;
    if (!Array.isArray(rows)) fail(`${path}.default`, 'tableau de lignes attendu');
    if (rows.length < minRows || rows.length > maxRows) fail(`${path}.default`, `entre ${minRows} et ${maxRows} lignes attendues`);
    element.default = rows.map((row, index) => tableRow(element, row, `${path}.default[${index}]`));
    return element;
  }
  fail(`${path}.type`, `type inconnu « ${base.type} »`);
}

export function listSheetElements(schema) {
  return schema.sections.flatMap((section) => section.elements.map((element) => ({ section, element })));
}

/** Palette d'affectation automatique des couleurs de ressources (jauges). */
export const RESOURCE_COLORS = ['#d7b46a', '#7f9fb2', '#9b87b8', '#7dbb9b', '#d47b6d', '#c58ab5', '#5b8dd9', '#4fb3a9', '#c96f4a', '#8fbf6f'];
const RESOURCE_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Couleur de chaque ressource : celle du template si elle est définie, sinon
 * affectation automatique dans l'ordre du schéma. L'automatique évite les
 * couleurs déjà prises (explicites ou déjà attribuées) pour garder des jauges
 * distinctes tant que la palette n'est pas épuisée. Couvre aussi les anciens
 * snapshots de fiches sans couleurs.
 */
export function getResourceColors(schema) {
  const colors = {};
  const used = new Set();
  for (const { element } of listSheetElements(schema)) {
    if (element.type === 'resource' && element.color) used.add(element.color);
  }
  let autoIndex = 0;
  for (const { element } of listSheetElements(schema)) {
    if (element.type !== 'resource') continue;
    if (element.color) { colors[element.id] = element.color; continue; }
    let skips = 0;
    while (used.has(RESOURCE_COLORS[autoIndex % RESOURCE_COLORS.length]) && skips < RESOURCE_COLORS.length) {
      autoIndex += 1;
      skips += 1;
    }
    const color = RESOURCE_COLORS[autoIndex % RESOURCE_COLORS.length];
    colors[element.id] = color;
    used.add(color);
    autoIndex += 1;
  }
  return colors;
}

function formulaReferences(source) {
  const references = [];
  const pattern = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const rest = source.slice(pattern.lastIndex);
    if (!match[0].includes('.') && /^\s*\(/.test(rest)) continue;
    references.push(match[0]);
  }
  return references;
}

function rollReferences(source) {
  return [...source.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\}/g)].map((match) => match[1]);
}

// Valide les appels de fonctions d'agrégation d'une formule : arguments en
// « table.colonne », table et colonne existantes, types compatibles avec le
// rôle de chaque argument (valeur numérique, ou filtre booléen/numérique).
function validateAggregateCalls(source, elements, path) {
  const names = Object.keys(TABLE_AGGREGATES).join('|');
  const pattern = new RegExp(`\\b(${names})\\s*\\(([^()]*)\\)`, 'g');
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const [, name, argsSource] = match;
    const definition = TABLE_AGGREGATES[name];
    const args = argsSource.split(',').map((arg) => arg.trim()).filter((arg) => arg.length > 0);
    if (args.length !== definition.arity) fail(path, `${name} attend ${definition.arity} argument(s)`);
    args.forEach((arg, index) => {
      const parts = /^([A-Za-z][A-Za-z0-9_-]*)\.([A-Za-z][A-Za-z0-9_-]*)$/.exec(arg);
      if (!parts) fail(path, `${name} : référence « ${arg} » invalide (table.colonne attendue)`);
      const [, tableId, columnId] = parts;
      const table = elements.get(tableId);
      if (!table || table.type !== 'table') fail(path, `${name} : « ${tableId} » n'est pas une table`);
      const column = table.columns.find((entry) => entry.id === columnId);
      if (!column) fail(path, `${name} : colonne inconnue « ${columnId} » dans la table « ${tableId} »`);
      if (index === definition.filterIndex) {
        if (!['boolean', 'number'].includes(column.type)) {
          fail(path, `${name} : la colonne de filtre « ${tableId}.${columnId} » doit être booléenne ou numérique`);
        }
      } else if (!['number', 'boolean', 'select'].includes(column.type)
        || (column.type === 'select' && !column.optionsFrom && column.options.every((option) => typeof option.value === 'string'))) {
        fail(path, `${name} : la colonne « ${tableId}.${columnId} » n'est pas numérique`);
      }
    });
  }
}

function validateDependencies(schema, elements) {
  const hidden = getHiddenElementIds(schema);
  const check = (source, references, ownerHidden, path) => {
    for (const reference of references) {
      const id = reference.split('.')[0];
      if (!elements.has(id)) fail(path, `référence inconnue « ${reference} »`);
      if (hidden.has(id) && !ownerHidden) fail(path, `un élément public ne peut pas dépendre du champ MJ « ${id} »`);
    }
  };
  for (const { element } of listSheetElements(schema)) {
    if (element.type === 'computed') {
      check(element.formula, formulaReferences(element.formula), element.gmOnly, `Élément ${element.id}`);
      validateAggregateCalls(element.formula, elements, `Élément ${element.id}`);
    }
    if (element.type === 'resource' && isObject(element.max)) {
      check(element.max.formula, formulaReferences(element.max.formula), element.gmOnly, `Ressource ${element.id}`);
      validateAggregateCalls(element.max.formula, elements, `Ressource ${element.id}`);
    }
    if (element.roll && typeof element.roll === 'string') check(element.roll, rollReferences(element.roll), element.gmOnly, `Jet ${element.id}`);
    if (element.type === 'table' && element.roll) {
      // Les références de colonnes sont validées contre les colonnes de la table,
      // les autres contre les éléments de la fiche.
      const columnIds = new Set(element.columns.map((column) => column.id));
      for (const reference of rollReferences(element.roll.expression)) {
        const id = reference.split('.')[0];
        if (columnIds.has(id) && !reference.includes('.')) continue;
        if (!elements.has(id)) fail(`Jet ${element.id}`, `référence inconnue « ${reference} »`);
        if (hidden.has(id) && !element.gmOnly) fail(`Jet ${element.id}`, `un élément public ne peut pas dépendre du champ MJ « ${id} »`);
      }
    }
  }
  for (const action of schema.actions) {
    // Les références qui désignent un paramètre sont résolues sur sa valeur :
    // elles ne sont pas validées contre les éléments de la fiche (les paramètres
    // masquent les éléments de même identifiant, comme les colonnes de table).
    const paramIds = new Set((action.params || []).map((param) => param.id));
    for (const reference of rollReferences(action.expression)) {
      const [id, property] = reference.split('.');
      if (paramIds.has(id)) {
        if (property) fail(`Action ${action.id}`, `le paramètre « ${id} » est scalaire : référence « ${reference} » invalide`);
        continue;
      }
      if (!elements.has(id)) fail(`Action ${action.id}`, `référence inconnue « ${reference} »`);
      if (hidden.has(id) && !action.gmOnly) fail(`Action ${action.id}`, `un élément public ne peut pas dépendre du champ MJ « ${id} »`);
    }
  }
  for (const state of schema.states || []) {
    for (const modifier of state.modifiers) {
      const target = elements.get(modifier.target);
      if (!target) fail(`État ${state.id}`, `cible inconnue « ${modifier.target} »`);
      if (!['number', 'select', 'boolean', 'computed', 'resource'].includes(target.type)) {
        fail(`État ${state.id}`, `la cible « ${modifier.target} » n'est pas numérique`);
      }
      if (target.type === 'select' && !target.optionsFrom && target.options.every((option) => typeof option.value === 'string')) {
        fail(`État ${state.id}`, `la cible « ${modifier.target} » n'est pas numérique`);
      }
      // Comme les formules et jets publics, un état ne peut pas cibler un
      // champ réservé au MJ (sinon sa puce révélerait l'existence du champ).
      if (hidden.has(modifier.target)) {
        fail(`État ${state.id}`, `un état ne peut pas cibler le champ MJ « ${modifier.target} »`);
      }
    }
  }
  for (const [key, reference] of Object.entries(schema.summary || {})) {
    if (typeof reference === 'string' && hidden.has(reference)) fail(`summary.${key}`, 'un champ résumé ne peut pas être réservé au MJ');
  }
  for (const reference of schema.summary?.resources || []) {
    if (hidden.has(reference)) fail('summary.resources', 'une ressource de résumé ne peut pas être réservée au MJ');
  }
}

// Résout les `optionsFrom` en listes d'options concrètes : chaque élément de la
// section ciblée devient une option { value: element.id, label: element.label }.
// Appelé après l'analyse de toutes les sections, avant createInitialValues.
function resolveOptionsFrom(schema) {
  const sectionMap = new Map(schema.sections.map((section) => [section.id, section]));
  const resolveSelect = (element, path, ownerGmOnly = element.gmOnly) => {
    if (element.type !== 'select' || !element.optionsFrom) return;
    const target = sectionMap.get(element.optionsFrom);
    if (!target) fail(path, `section inconnue « ${element.optionsFrom} » dans optionsFrom`);
    if (target.elements.length === 0) fail(path, `la section « ${element.optionsFrom} » ne contient aucun élément`);
    // Une section MJ ne peut pas alimenter les options d'un champ public.
    const targetHidden = target.gmOnly || target.elements.every((el) => el.gmOnly);
    if (targetHidden && !ownerGmOnly) fail(path, `optionsFrom « ${element.optionsFrom} » référence une section réservée au MJ`);
    element.options = target.elements.map((el) => ({ value: el.id, label: el.label }));
    if (!element.default) element.default = element.options[0].value;
    scalarValue(element, element.default, `${path}.default`);
  };
  for (const { element } of listSheetElements(schema)) {
    if (element.type === 'table') {
      for (const column of element.columns) resolveSelect(column, `colonne ${column.id} de la table ${element.id}`);
      // Re-valide les lignes par défaut maintenant que les options sont résolues.
      if (element.default.length > 0) {
        element.default = element.default.map((row, index) => tableRow(element, row, `table ${element.id}.default[${index}]`));
      }
    } else {
      resolveSelect(element, `élément ${element.id}`);
    }
  }
  for (const action of schema.actions) {
    for (const param of action.params || []) {
      resolveSelect(param, `paramètre ${param.id} de l’action ${action.id}`, action.gmOnly);
    }
  }
}

export function validateSheetSchema(input) {
  const raw = object(input, 'Template');
  if (raw.format !== SHEET_FORMAT) fail('format', `« ${SHEET_FORMAT} » attendu`);
  if (raw.version !== SHEET_VERSION) fail('version', `${SHEET_VERSION} attendu`);
  const schema = {
    format: SHEET_FORMAT,
    version: SHEET_VERSION,
    id: identifier(raw.id, 'id'),
    name: string(raw.name, 'name', { max: 80 }).trim(),
    sections: [],
    actions: [],
    states: [],
  };
  if (raw.description !== undefined) schema.description = string(raw.description, 'description', { max: 2000, allowEmpty: true });
  if (raw.authors !== undefined) {
    if (!Array.isArray(raw.authors) || raw.authors.length > 20) fail('authors', 'tableau de 20 auteurs maximum attendu');
    schema.authors = raw.authors.map((author, index) => string(author, `authors[${index}]`, { max: 120 }));
  }
  if (raw.summary !== undefined) {
    object(raw.summary, 'summary');
    schema.summary = {};
    for (const key of ['name', 'subtitle', 'level', 'hitPoints']) {
      if (raw.summary[key] !== undefined) schema.summary[key] = identifier(raw.summary[key], `summary.${key}`);
    }
    // Ressources affichées dans l'en-tête de la fiche (barre de résumé).
    if (raw.summary.resources !== undefined) {
      if (!Array.isArray(raw.summary.resources) || raw.summary.resources.length < 1 || raw.summary.resources.length > 20) {
        fail('summary.resources', 'tableau de 1 à 20 identifiants de ressources attendu');
      }
      const seen = new Set();
      schema.summary.resources = raw.summary.resources.map((reference, index) => {
        const id = identifier(reference, `summary.resources[${index}]`);
        if (seen.has(id)) fail(`summary.resources[${index}]`, `ressource dupliquée « ${id} »`);
        seen.add(id);
        return id;
      });
    }
  }
  if (!Array.isArray(raw.sections) || raw.sections.length < 1 || raw.sections.length > 100) fail('sections', 'entre 1 et 100 sections attendues');
  const sectionIds = new Set();
  const elementIds = new Set();
  schema.sections = raw.sections.map((sectionInput, sectionIndex) => {
    const path = `sections[${sectionIndex}]`;
    const section = object(sectionInput, path);
    const id = identifier(section.id, `${path}.id`);
    if (sectionIds.has(id)) fail(`${path}.id`, 'identifiant de section dupliqué');
    sectionIds.add(id);
    if (!Array.isArray(section.elements) || section.elements.length < 1 || section.elements.length > 100) fail(`${path}.elements`, 'entre 1 et 100 éléments attendus');
    const gmOnly = boolean(section.gmOnly, `${path}.gmOnly`);
    const columns = section.columns === undefined ? 1 : integer(section.columns, `${path}.columns`, 1, 6);
    // Onglet de la fiche : les sections portant le même libellé sont regroupées.
    // Le libellé est rogné car il sert de clé de regroupement.
    const tab = section.tab === undefined ? undefined : string(section.tab, `${path}.tab`, { max: 120 }).trim();
    const elements = section.elements.map((element, elementIndex) => {
      const normalized = normalizeElement(element, `${path}.elements[${elementIndex}]`);
      if (elementIds.has(normalized.id)) fail(`${path}.elements[${elementIndex}].id`, `identifiant d’élément dupliqué « ${normalized.id} »`);
      elementIds.add(normalized.id);
      return { ...normalized, gmOnly: Boolean(gmOnly || normalized.gmOnly) };
    });
    return { id, title: string(section.title, `${path}.title`, { max: 120 }), columns, gmOnly, elements, ...(tab !== undefined ? { tab } : {}) };
  });
  if (raw.actions !== undefined) {
    if (!Array.isArray(raw.actions) || raw.actions.length > 50) fail('actions', 'tableau de 50 actions maximum attendu');
    const actionIds = new Set();
    schema.actions = raw.actions.map((actionInput, index) => {
      const path = `actions[${index}]`;
      const action = object(actionInput, path);
      const id = identifier(action.id, `${path}.id`);
      if (actionIds.has(id)) fail(`${path}.id`, 'identifiant d’action dupliqué');
      actionIds.add(id);
      // Paramètres demandés dans une modale avant le jet. Ils sont normalisés
      // comme des colonnes de table (text, number, select, boolean) : un select
      // à optionsFrom enregistre l'identifiant d'un élément, résolu indirectement.
      let params;
      if (action.params !== undefined) {
        if (!Array.isArray(action.params) || action.params.length < 1 || action.params.length > 20) {
          fail(`${path}.params`, 'tableau de 1 à 20 paramètres attendu');
        }
        const paramIds = new Set();
        params = action.params.map((paramInput, paramIndex) => {
          const paramPath = `${path}.params[${paramIndex}]`;
          const normalized = normalizeElement(paramInput, paramPath, true);
          if (normalized.type === 'longtext') fail(paramPath, 'paramètre invalide (text, number, select ou boolean uniquement)');
          if (normalized.detail) fail(`${paramPath}.detail`, 'réservé aux colonnes des tables');
          if (paramIds.has(normalized.id)) fail(`${paramPath}.id`, 'identifiant de paramètre dupliqué');
          paramIds.add(normalized.id);
          return normalized;
        });
      }
      return {
        id,
        label: string(action.label, `${path}.label`, { max: 120 }),
        expression: string(action.expression, `${path}.expression`, { max: 500 }),
        gmOnly: boolean(action.gmOnly, `${path}.gmOnly`),
        ...(params ? { params } : {}),
        ...(action.description !== undefined ? { description: string(action.description, `${path}.description`, { max: 500, allowEmpty: true }) } : {}),
      };
    });
  }
  if (raw.states !== undefined) {
    if (!Array.isArray(raw.states) || raw.states.length > 50) fail('states', 'tableau de 50 états maximum attendu');
    const stateIds = new Set();
    // Les états n'ont pas de réserve MJ : toute personne pouvant modifier la
    // fiche peut appliquer ou retirer n'importe quel état.
    for (const [index, stateInput] of raw.states.entries()) {
      if (isObject(stateInput) && stateInput.gmOnly !== undefined) {
        fail(`states[${index}].gmOnly`, 'non pris en charge sur les états : les états sont modifiables par toute personne pouvant éditer la fiche');
      }
    }
    schema.states = raw.states.map((stateInput, index) => {
      const path = `states[${index}]`;
      const state = object(stateInput, path);
      const id = identifier(state.id, `${path}.id`);
      if (stateIds.has(id)) fail(`${path}.id`, 'identifiant d’état dupliqué');
      stateIds.add(id);
      if (!Array.isArray(state.modifiers) || state.modifiers.length < 1 || state.modifiers.length > 20) {
        fail(`${path}.modifiers`, 'tableau de 1 à 20 modificateurs attendu');
      }
      const modifiers = state.modifiers.map((modifierInput, modifierIndex) => {
        const modifierPath = `${path}.modifiers[${modifierIndex}]`;
        const modifier = object(modifierInput, modifierPath);
        return {
          target: identifier(modifier.target, `${modifierPath}.target`),
          delta: finite(modifier.delta, `${modifierPath}.delta`),
        };
      });
      return {
        id,
        label: string(state.label, `${path}.label`, { max: 120 }),
        modifiers,
        ...(state.description !== undefined ? { description: string(state.description, `${path}.description`, { max: 500, allowEmpty: true }) } : {}),
      };
    });
  }
  if (elementIds.size > 500) fail('sections', '500 éléments maximum dans un template');
  // Résout les optionsFrom en options concrètes avant toute validation de valeurs.
  resolveOptionsFrom(schema);
  const elements = new Map(listSheetElements(schema).map(({ element }) => [element.id, element]));
  for (const [key, reference] of Object.entries(schema.summary || {})) {
    if (typeof reference !== 'string') continue; // resources : tableau traité ci-dessous
    const element = elements.get(reference);
    if (!element) fail(`summary.${key}`, `élément inconnu « ${reference} »`);
    if (key === 'hitPoints' && element.type !== 'resource') fail(`summary.${key}`, 'une ressource est attendue');
    if (key === 'level' && !['number', 'select', 'computed'].includes(element.type)) fail(`summary.${key}`, 'un élément numérique est attendu');
    if (['name', 'subtitle'].includes(key) && !['text', 'longtext', 'select'].includes(element.type)) fail(`summary.${key}`, 'un élément texte est attendu');
  }
  for (const reference of schema.summary?.resources || []) {
    const element = elements.get(reference);
    if (!element) fail('summary.resources', `élément inconnu « ${reference} »`);
    if (element.type !== 'resource') fail('summary.resources', `« ${reference} » n'est pas une ressource`);
  }
  validateDependencies(schema, elements);
  // Valide aussi les formules, les références et les valeurs initiales à l'import.
  const initial = createInitialValues(schema);
  for (const { element } of listSheetElements(schema)) {
    if (element.roll && typeof element.roll === 'string') resolveRollExpression(element.roll, schema, initial);
    if (element.type === 'table' && element.roll) {
      // Valide l'expression de jet de ligne avec une ligne remplie des défauts.
      const sampleRow = Object.fromEntries(element.columns.map((column) => [column.id, column.default]));
      resolveTableRowRoll(element.roll.expression, element, sampleRow, schema, initial);
    }
  }
  for (const action of schema.actions) {
    // Valide l'expression avec une entrée remplie des défauts des paramètres.
    const sampleParams = Object.fromEntries((action.params || []).map((param) => [param.id, param.default]));
    resolveActionRoll(action, sampleParams, schema, initial);
  }
  // Systèmes de dés déclaratifs contribués à la campagne quand ce template
  // y est associé (ex. « dQin ») : validés comme le reste du schéma.
  if (raw.diceSystems !== undefined) {
    schema.diceSystems = validateDiceSystemList(raw.diceSystems, 'diceSystems');
  }
  return schema;
}

function defaultValues(schema) {
  const values = {};
  for (const { element } of listSheetElements(schema)) {
    if (element.type === 'computed') continue;
    if (element.type === 'resource') values[element.id] = { current: element.default ?? element.min };
    else values[element.id] = clone(element.default);
  }
  return values;
}

function normalizeValues(schema, input, base, enforceRequired) {
  if (input !== undefined && !isObject(input)) fail('values', 'objet de valeurs attendu');
  const source = input || {};
  const merged = { ...clone(base || defaultValues(schema)), ...clone(source) };
  const values = {};
  for (const { element } of listSheetElements(schema)) {
    const path = `values.${element.id}`;
    if (element.type === 'computed') continue;
    const value = merged[element.id];
    if (element.type === 'resource') {
      object(value, path);
      values[element.id] = { current: finite(value.current, `${path}.current`) };
    } else if (element.type === 'table') {
      if (!Array.isArray(value)) fail(path, 'tableau de lignes attendu');
      if (value.length < element.minRows || value.length > element.maxRows) fail(path, `entre ${element.minRows} et ${element.maxRows} lignes attendues`);
      values[element.id] = value.map((row, index) => tableRow(element, row, `${path}[${index}]`, enforceRequired));
    } else {
      values[element.id] = scalarValue(element, value, path, enforceRequired);
    }
  }
  // Les maximums peuvent dépendre d'autres champs. On les évalue avant de
  // borner les courants, puis on réévalue pour les formules qui utilisent pv.current.
  // Sans maximum (max null), seul le minimum borne le courant.
  let evaluation = evaluateSheet(schema, values);
  for (const { element } of listSheetElements(schema)) {
    if (element.type !== 'resource') continue;
    const resource = evaluation.resources[element.id];
    const bounded = Math.max(element.min, values[element.id].current);
    values[element.id].current = resource.max === null ? bounded : Math.min(resource.max, bounded);
  }
  evaluation = evaluateSheet(schema, values);
  return values;
}

export function createInitialValues(schema) {
  const preliminary = normalizeValues(schema, {}, defaultValues(schema), false);
  const evaluation = evaluateSheet(schema, preliminary);
  for (const { element } of listSheetElements(schema)) {
    if (element.type === 'resource' && element.default === undefined && element.starts === 'full') {
      preliminary[element.id].current = evaluation.resources[element.id].max;
    }
  }
  return normalizeValues(schema, preliminary, preliminary, false);
}

export function validateSheetValues(schema, input, options = {}) {
  const base = options.base ? clone(options.base) : createInitialValues(schema);
  return normalizeValues(schema, input, base, options.enforceRequired !== false);
}

/**
 * Migre des valeurs vers un nouveau schéma de template (mise à jour du
 * catalogue). Conserve les valeurs dont l'élément existe toujours et reste
 * valides, complète les nouveaux éléments avec leurs défauts et ignore les
 * éléments retirés. Les cellules de table sont migrées colonne par colonne ;
 * une valeur devenue invalide (option retirée, type changé, hors bornes)
 * retombe sur le défaut de l'élément sans faire échouer toute la migration.
 * Les champs requis ne sont pas imposés : une fiche migrée reste enregistrable.
 */
export function migrateSheetValues(values, schema) {
  const base = createInitialValues(schema);
  const source = isObject(values) ? values : {};
  const candidate = {};
  for (const { element } of listSheetElements(schema)) {
    if (element.type === 'computed' || !hasOwn(source, element.id)) continue;
    if (element.type === 'table' && Array.isArray(source[element.id])) {
      candidate[element.id] = source[element.id].slice(0, element.maxRows).map((row) => {
        if (!isObject(row)) return {};
        const migrated = {};
        for (const column of element.columns) {
          if (!hasOwn(row, column.id)) continue;
          try {
            migrated[column.id] = scalarValue(column, row[column.id], `values.${element.id}.${column.id}`);
          } catch { /* cellule incompatible : le défaut de colonne s'appliquera */ }
        }
        return migrated;
      });
    } else {
      candidate[element.id] = clone(source[element.id]);
    }
  }
  try {
    return validateSheetValues(schema, candidate, { base, enforceRequired: false });
  } catch {
    // Repli champ par champ : seule la valeur fautive retourne au défaut.
    const migrated = clone(base);
    for (const [id, value] of Object.entries(candidate)) {
      try {
        migrated[id] = validateSheetValues(schema, { [id]: value }, { base, enforceRequired: false })[id];
      } catch { /* conserve le défaut */ }
    }
    return validateSheetValues(schema, migrated, { base, enforceRequired: false });
  }
}

/**
 * Fonctions d'agrégation sur les tables, utilisables dans les formules
 * (éléments computed, maximums de ressources). Le parseur transmet leurs
 * arguments comme références brutes « table.colonne ». La colonne de filtre
 * (filterIndex) retient les lignes où elle est vraie (booléen true ou nombre
 * non nul) ; une colonne de valeur select à optionsFrom résout l'élément visé
 * (ex. « dex » → taille du dé, c'est-à-dire la valeur max du dé). Les sommes
 * et max valent 0 quand aucune ligne n'est retenue.
 */
const TABLE_AGGREGATES = {
  tableCountIf: {
    arity: 1,
    filterIndex: 0,
    apply: (references, context) => context.filteredRows(references[0]).length,
  },
  tableSumIf: {
    arity: 2,
    filterIndex: 1,
    apply: (references, context) => context.filteredRows(references[1])
      .reduce((sum, row) => sum + context.cellValue(references[0], row), 0),
  },
  tableMaxIf: {
    arity: 2,
    filterIndex: 1,
    apply: (references, context) => {
      const rows = context.filteredRows(references[1]);
      return rows.length === 0 ? 0 : Math.max(...rows.map((row) => context.cellValue(references[0], row)));
    },
  },
};

export function evaluateSheet(schema, values, activeStates = []) {
  const entries = listSheetElements(schema);
  const elements = new Map(entries.map(({ element }) => [element.id, element]));
  const cache = new Map();
  const resolving = new Set();

  // Modificateurs des états actifs : somme des deltas par élément cible. Les
  // états agissent comme un filtre sur l'évaluation (formules, jets, résumé) :
  // les valeurs stockées ne sont jamais modifiées.
  const modifiers = new Map();
  const activeIds = new Set(Array.isArray(activeStates) ? activeStates : []);
  for (const state of Array.isArray(schema.states) ? schema.states : []) {
    if (!activeIds.has(state.id)) continue;
    for (const modifier of state.modifiers) {
      modifiers.set(modifier.target, (modifiers.get(modifier.target) || 0) + modifier.delta);
    }
  }

  function resolve(reference) {
    if (cache.has(reference)) return cache.get(reference);
    if (resolving.has(reference)) {
      const error = new Error(`Référence circulaire détectée : ${reference}`);
      error.status = 400;
      throw error;
    }
    const [id, property] = String(reference).split('.');
    const element = elements.get(id);
    if (!element) {
      const error = new Error(`Référence inconnue « ${reference} »`);
      error.status = 400;
      throw error;
    }
    resolving.add(reference);
    try {
      let result;
      if (property) {
        if (element.type !== 'resource' || !['current', 'value', 'max', 'maximum'].includes(property)) {
          const error = new Error(`Référence invalide « ${reference} »`);
          error.status = 400;
          throw error;
        }
        if (property === 'current' || property === 'value') {
          result = Number(values[id]?.current);
        } else {
          if (element.max === undefined) {
            const error = new Error(`La ressource « ${id} » n'a pas de maximum`);
            error.status = 400;
            throw error;
          }
          result = typeof element.max === 'number' ? element.max : evaluateFormula(element.max.formula, resolve, aggregateFunctions);
          if (!Number.isFinite(result) || result < element.min) {
            const error = new Error(`Maximum invalide pour la ressource ${id}`);
            error.status = 400;
            throw error;
          }
        }
      } else if (element.type === 'computed') {
        result = evaluateFormula(element.formula, resolve, aggregateFunctions);
      } else if (element.type === 'resource') {
        result = Number(values[id]?.current);
      } else if (element.type === 'number') {
        result = Number(values[id]);
      } else if (element.type === 'select' || element.type === 'boolean') {
        const value = values[id];
        // Select à optionsFrom : la valeur stockée est l'id d'un élément de la
        // fiche, résolu indirectement (ex. « dex » → valeur numérique de dex).
        if (element.type === 'select' && element.optionsFrom && typeof value === 'string' && elements.has(value)) {
          result = resolve(value);
        } else if (!['number', 'boolean'].includes(typeof value)) {
          const error = new Error(`La référence ${id} n'est pas numérique`);
          error.status = 400;
          throw error;
        } else {
          result = Number(value);
        }
      } else {
        const error = new Error(`La référence ${id} n'est pas numérique`);
        error.status = 400;
        throw error;
      }
      // Modificateur d'état : s'ajoute à la valeur de base de l'élément cible
      // (pour une ressource, « pv » et « pv.current » désignent le courant ;
      // « pv.max » n'est pas modifié directement, mais les formules qui
      // référencent la cible le sont).
      const modifierKey = property ? (property === 'current' || property === 'value' ? id : null) : id;
      if (modifierKey !== null && modifiers.has(modifierKey)) result += modifiers.get(modifierKey);
      if (!Number.isFinite(result)) {
        const error = new Error(`Valeur numérique invalide pour « ${reference} »`);
        error.status = 400;
        throw error;
      }
      cache.set(reference, result);
      return result;
    } finally {
      resolving.delete(reference);
    }
  }

  // --- Agrégats de table utilisables dans les formules -----------------------
  // Résout une référence « table.colonne » en sa colonne et les lignes de la table.
  const aggregateColumn = (reference) => {
    const [tableId, columnId] = String(reference).split('.');
    const table = elements.get(tableId);
    if (!table || table.type !== 'table' || !columnId) {
      const error = new Error(`Référence d'agrégation invalide « ${reference} » (table.colonne attendue)`);
      error.status = 400;
      throw error;
    }
    const column = table.columns.find((entry) => entry.id === columnId);
    if (!column) {
      const error = new Error(`Colonne inconnue « ${columnId} » dans la table « ${tableId} »`);
      error.status = 400;
      throw error;
    }
    return { column, rows: Array.isArray(values[tableId]) ? values[tableId] : [] };
  };

  // Valeur numérique d'une cellule : un select à optionsFrom résout l'élément
  // visé indirectement (avec les modificateurs des états actifs).
  const aggregateCellValue = (reference, row) => {
    const { column } = aggregateColumn(reference);
    const cellValue = hasOwn(row, column.id) ? row[column.id] : column.default;
    if (column.type === 'select' && column.optionsFrom && typeof cellValue === 'string') {
      if (!elements.has(cellValue)) {
        const error = new Error(`Élément inconnu « ${cellValue} » référencé par « ${reference} »`);
        error.status = 400;
        throw error;
      }
      return resolve(cellValue);
    }
    if (typeof cellValue === 'number' && Number.isFinite(cellValue)) return cellValue;
    if (typeof cellValue === 'boolean') return Number(cellValue);
    const error = new Error(`Valeur non numérique pour « ${reference} »`);
    error.status = 400;
    throw error;
  };

  // Lignes dont la colonne de filtre est vraie (booléen true, nombre non nul).
  const aggregateFilteredRows = (reference) => {
    const { column, rows } = aggregateColumn(reference);
    return rows.filter((row) => {
      const cellValue = hasOwn(row, column.id) ? row[column.id] : column.default;
      if (typeof cellValue === 'boolean') return cellValue;
      if (typeof cellValue === 'number' && Number.isFinite(cellValue)) return cellValue !== 0;
      const error = new Error(`Colonne de filtre « ${reference} » non booléenne ou numérique`);
      error.status = 400;
      throw error;
    });
  };

  const aggregateFunctions = Object.fromEntries(Object.entries(TABLE_AGGREGATES).map(([name, definition]) => [name, (references) => {
    if (references.length !== definition.arity) {
      const error = new Error(`${name} attend ${definition.arity} argument(s)`);
      error.status = 400;
      throw error;
    }
    return definition.apply(references, { filteredRows: aggregateFilteredRows, cellValue: aggregateCellValue });
  }]));

  const computed = {};
  const resources = {};
  for (const { element } of entries) {
    if (element.type === 'computed') computed[element.id] = resolve(element.id);
    if (element.type === 'resource') {
      // max null = ressource sans maximum (score seul, sans jauge).
      const max = element.max === undefined ? null : resolve(`${element.id}.max`);
      const current = resolve(`${element.id}.current`);
      resources[element.id] = { current, min: element.min, max };
    }
  }
  // Un résumé de niveau doit rester numérique après chaque changement de select.
  if (schema.summary?.level) resolve(schema.summary.level);
  return { computed, resources, resolve };
}

export function resolveRollExpression(expression, schema, values, activeStates = []) {
  const source = string(expression, 'expression', { max: 500 });
  const evaluation = evaluateSheet(schema, values, activeStates);
  let resolved = source.replace(/\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\}/g, (_, reference) => String(evaluation.resolve(reference)));
  if (/[{}]/.test(resolved)) {
    const error = new Error('Expression de jet invalide : accolades ou référence mal formée');
    error.status = 400;
    throw error;
  }
  // Évite « 2d6 + -2 » lorsque le modificateur résolu est négatif.
  resolved = resolved.replace(/\s*\+\s*-\s*/g, ' - ').replace(/\s*-\s*-\s*/g, ' + ').trim();
  return resolved;
}

/**
 * Cœur de résolution des jets à portée locale (ligne de table, paramètres
 * d'action). Les références `{id}` désignant un élément de la portée lisent sa
 * valeur : pour un select à `optionsFrom`, la valeur est l'identifiant d'un
 * élément de la fiche, résolu indirectement (ex. « dex » → 8, d'où
 * `1d{attribut1}` → `1d8`). Les autres références sont résolues au niveau de
 * la fiche, comme pour resolveRollExpression.
 */
function resolveScopedRoll(expression, scopeElements, scopeValues, schema, values, activeStates) {
  const source = string(expression, 'expression', { max: 500 });
  const evaluation = evaluateSheet(schema, values, activeStates);
  const scopeMap = new Map(scopeElements.map((element) => [element.id, element]));
  const elementIds = new Set(listSheetElements(schema).map(({ element }) => element.id));

  const resolveReference = (reference) => {
    const [id, property] = reference.split('.');
    if (!property && scopeMap.has(id)) {
      const scopeElement = scopeMap.get(id);
      const cellValue = scopeValues && hasOwn(scopeValues, id) ? scopeValues[id] : scopeElement.default;
      // Select à optionsFrom : la valeur stockée est l'id d'un élément de la fiche.
      if (scopeElement.type === 'select' && scopeElement.optionsFrom && typeof cellValue === 'string') {
        if (!elementIds.has(cellValue)) {
          const error = new Error(`Élément inconnu « ${cellValue} » référencé par « ${id} »`);
          error.status = 400;
          throw error;
        }
        return evaluation.resolve(cellValue);
      }
      if (typeof cellValue === 'number' && Number.isFinite(cellValue)) return cellValue;
      if (typeof cellValue === 'boolean') return Number(cellValue);
      const error = new Error(`Valeur non numérique pour « ${id} »`);
      error.status = 400;
      throw error;
    }
    return evaluation.resolve(reference);
  };

  let resolved = source.replace(/\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\}/g, (_, reference) => String(resolveReference(reference)));
  if (/[{}]/.test(resolved)) {
    const error = new Error('Expression de jet invalide : accolades ou référence mal formée');
    error.status = 400;
    throw error;
  }
  resolved = resolved.replace(/\s*\+\s*-\s*/g, ' - ').replace(/\s*-\s*-\s*/g, ' + ').trim();
  return resolved;
}

/**
 * Résout l'expression de jet d'une ligne de table (voir resolveScopedRoll).
 */
export function resolveTableRowRoll(expression, table, row, schema, values, activeStates = []) {
  return resolveScopedRoll(expression, table.columns, row, schema, values, activeStates);
}

/**
 * Résout l'expression de jet d'une action paramétrée : les références `{param}`
 * lisent les valeurs saisies dans la modale (défaut si absentes), les autres
 * références sont résolues au niveau de la fiche.
 */
export function resolveActionRoll(action, paramValues, schema, values, activeStates = []) {
  return resolveScopedRoll(action.expression, action.params || [], paramValues, schema, values, activeStates);
}

/**
 * Valide et normalise les valeurs des paramètres d'une action (défaut si
 * absente). Un select à optionsFrom doit recevoir l'identifiant d'un élément
 * de sa liste d'options.
 */
export function validateActionParams(action, input) {
  const source = input === undefined ? {} : object(input, 'params');
  const values = {};
  for (const param of action.params || []) {
    const value = hasOwn(source, param.id) ? source[param.id] : param.default;
    values[param.id] = scalarValue(param, value, `params.${param.id}`);
  }
  return values;
}

export function getSheetSummary(schema, values, activeStates = []) {
  const evaluation = evaluateSheet(schema, values, activeStates);
  const summary = schema.summary || {};
  const rawName = summary.name ? values[summary.name] : undefined;
  const rawSubtitle = summary.subtitle ? values[summary.subtitle] : undefined;
  // hitPoints reste la jauge des listes de personnages ; à défaut, la première
  // ressource du résumé sert de jauge principale.
  const hitPointsId = summary.hitPoints || summary.resources?.[0];
  const hitPoints = hitPointsId ? evaluation.resources[hitPointsId] : null;
  const summaryText = (value, fallback) => {
    if (!['string', 'number', 'boolean'].includes(typeof value)) return fallback;
    const text = String(value).trim();
    return text ? text.slice(0, 80) : fallback;
  };
  const elements = new Map(listSheetElements(schema).map(({ element }) => [element.id, element]));
  const colors = getResourceColors(schema);
  const resources = (summary.resources || []).map((id) => {
    const resource = evaluation.resources[id];
    return {
      id,
      label: elements.get(id)?.label || id,
      color: colors[id] ?? RESOURCE_COLORS[0],
      current: resource?.current ?? 0,
      min: resource?.min ?? 0,
      max: resource ? resource.max : null,
    };
  });
  return {
    name: summaryText(rawName, schema.name),
    subtitle: summaryText(rawSubtitle, schema.name),
    level: summary.level ? evaluation.resolve(summary.level) : 0,
    hp: hitPoints?.current ?? 0,
    maxHp: hitPoints?.max ?? 0,
    resources,
  };
}

export function getHiddenElementIds(schema) {
  return new Set(listSheetElements(schema).filter(({ section, element }) => section.gmOnly || element.gmOnly).map(({ element }) => element.id));
}

/**
 * Valide une liste d'états actifs contre le schéma : identifiants connus,
 * dédoublonnés. En mode non strict (migration de template), les états
 * inconnus sont ignorés au lieu de provoquer une erreur.
 */
export function normalizeActiveStates(schema, input, { strict = true } = {}) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) fail('states', 'tableau d’identifiants d’états attendu');
  const known = new Set((Array.isArray(schema.states) ? schema.states : []).map((state) => state.id));
  const result = [];
  for (const [index, id] of input.entries()) {
    const normalized = identifier(id, `states[${index}]`);
    if (!known.has(normalized)) {
      if (strict) fail(`states[${index}]`, `état inconnu « ${normalized} »`);
      continue;
    }
    if (!result.includes(normalized)) result.push(normalized);
  }
  return result;
}

export function projectSheetData(schema, values, includeGm) {
  if (includeGm) return { schema: clone(schema), values: clone(values || {}) };
  const visibleIds = new Set();
  const sections = schema.sections.map((section) => {
    const elements = section.elements.filter((element) => !section.gmOnly && !element.gmOnly);
    for (const element of elements) visibleIds.add(element.id);
    return { ...clone(section), elements: clone(elements) };
  }).filter((section) => section.elements.length > 0);
  const projected = {
    ...clone(schema),
    sections,
    actions: clone(schema.actions.filter((action) => !action.gmOnly)),
    // Les états ne sont pas filtrés : ils sont visibles et modifiables par
    // toute personne pouvant éditer la fiche.
    states: clone(Array.isArray(schema.states) ? schema.states : []),
  };
  const projectedValues = {};
  for (const id of visibleIds) {
    if (values && hasOwn(values, id)) projectedValues[id] = clone(values[id]);
  }
  return { schema: projected, values: projectedValues };
}
