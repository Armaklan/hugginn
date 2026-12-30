import { evaluateFormula } from './formula.js';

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
  if (raw.roll !== undefined) result.roll = string(raw.roll, `${path}.roll`, { max: 500 });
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
  if (column && (!COLUMN_TYPES.has(base.type) || raw.gmOnly || raw.roll || raw.wide)) {
    fail(path, 'colonne invalide (text, longtext, number, select ou boolean uniquement)');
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
    let max;
    if (typeof raw.max === 'number') max = finite(raw.max, `${path}.max`);
    else if (isObject(raw.max)) max = { formula: string(raw.max.formula, `${path}.max.formula`, { max: 500 }) };
    else fail(`${path}.max`, 'nombre ou { formula } attendu');
    if (typeof max === 'number' && max < min) fail(`${path}.max`, 'max ne peut pas être inférieur à min');
    const starts = raw.starts === undefined ? 'full' : string(raw.starts, `${path}.starts`, { max: 10 });
    if (!['full', 'empty'].includes(starts)) fail(`${path}.starts`, 'full ou empty attendu');
    const element = { ...base, min, max, starts };
    if (raw.default !== undefined) {
      element.default = finite(raw.default, `${path}.default`);
      if (typeof max === 'number' && (element.default < min || element.default > max)) fail(`${path}.default`, 'valeur hors des limites de la ressource');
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
    const element = { ...base, columns, minRows, maxRows, default: [] };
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
    if (element.type === 'computed') check(element.formula, formulaReferences(element.formula), element.gmOnly, `Élément ${element.id}`);
    if (element.type === 'resource' && isObject(element.max)) check(element.max.formula, formulaReferences(element.max.formula), element.gmOnly, `Ressource ${element.id}`);
    if (element.roll) check(element.roll, rollReferences(element.roll), element.gmOnly, `Jet ${element.id}`);
  }
  for (const action of schema.actions) check(action.expression, rollReferences(action.expression), action.gmOnly, `Action ${action.id}`);
  for (const [key, reference] of Object.entries(schema.summary || {})) {
    if (hidden.has(reference)) fail(`summary.${key}`, 'un champ résumé ne peut pas être réservé au MJ');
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
    const elements = section.elements.map((element, elementIndex) => {
      const normalized = normalizeElement(element, `${path}.elements[${elementIndex}]`);
      if (elementIds.has(normalized.id)) fail(`${path}.elements[${elementIndex}].id`, `identifiant d’élément dupliqué « ${normalized.id} »`);
      elementIds.add(normalized.id);
      return { ...normalized, gmOnly: Boolean(gmOnly || normalized.gmOnly) };
    });
    return { id, title: string(section.title, `${path}.title`, { max: 120 }), columns, gmOnly, elements };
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
      return {
        id,
        label: string(action.label, `${path}.label`, { max: 120 }),
        expression: string(action.expression, `${path}.expression`, { max: 500 }),
        gmOnly: boolean(action.gmOnly, `${path}.gmOnly`),
        ...(action.description !== undefined ? { description: string(action.description, `${path}.description`, { max: 500, allowEmpty: true }) } : {}),
      };
    });
  }
  if (elementIds.size > 500) fail('sections', '500 éléments maximum dans un template');
  const elements = new Map(listSheetElements(schema).map(({ element }) => [element.id, element]));
  for (const [key, reference] of Object.entries(schema.summary || {})) {
    const element = elements.get(reference);
    if (!element) fail(`summary.${key}`, `élément inconnu « ${reference} »`);
    if (key === 'hitPoints' && element.type !== 'resource') fail(`summary.${key}`, 'une ressource est attendue');
    if (key === 'level' && !['number', 'select', 'computed'].includes(element.type)) fail(`summary.${key}`, 'un élément numérique est attendu');
    if (['name', 'subtitle'].includes(key) && !['text', 'longtext', 'select'].includes(element.type)) fail(`summary.${key}`, 'un élément texte est attendu');
  }
  validateDependencies(schema, elements);
  // Valide aussi les formules, les références et les valeurs initiales à l'import.
  const initial = createInitialValues(schema);
  for (const { element } of listSheetElements(schema)) {
    if (element.roll) resolveRollExpression(element.roll, schema, initial);
  }
  for (const action of schema.actions) resolveRollExpression(action.expression, schema, initial);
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
  let evaluation = evaluateSheet(schema, values);
  for (const { element } of listSheetElements(schema)) {
    if (element.type !== 'resource') continue;
    const resource = evaluation.resources[element.id];
    values[element.id].current = Math.min(resource.max, Math.max(element.min, values[element.id].current));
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

export function evaluateSheet(schema, values) {
  const entries = listSheetElements(schema);
  const elements = new Map(entries.map(({ element }) => [element.id, element]));
  const cache = new Map();
  const resolving = new Set();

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
          result = typeof element.max === 'number' ? element.max : evaluateFormula(element.max.formula, resolve);
          if (!Number.isFinite(result) || result < element.min) {
            const error = new Error(`Maximum invalide pour la ressource ${id}`);
            error.status = 400;
            throw error;
          }
        }
      } else if (element.type === 'computed') {
        result = evaluateFormula(element.formula, resolve);
      } else if (element.type === 'resource') {
        result = Number(values[id]?.current);
      } else if (element.type === 'number') {
        result = Number(values[id]);
      } else if (element.type === 'select' || element.type === 'boolean') {
        const value = values[id];
        if (!['number', 'boolean'].includes(typeof value)) {
          const error = new Error(`La référence ${id} n'est pas numérique`);
          error.status = 400;
          throw error;
        }
        result = Number(value);
      } else {
        const error = new Error(`La référence ${id} n'est pas numérique`);
        error.status = 400;
        throw error;
      }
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

  const computed = {};
  const resources = {};
  for (const { element } of entries) {
    if (element.type === 'computed') computed[element.id] = resolve(element.id);
    if (element.type === 'resource') {
      const max = resolve(`${element.id}.max`);
      const current = resolve(`${element.id}.current`);
      resources[element.id] = { current, min: element.min, max };
    }
  }
  // Un résumé de niveau doit rester numérique après chaque changement de select.
  if (schema.summary?.level) resolve(schema.summary.level);
  return { computed, resources, resolve };
}

export function resolveRollExpression(expression, schema, values) {
  const source = string(expression, 'expression', { max: 500 });
  const evaluation = evaluateSheet(schema, values);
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

export function getSheetSummary(schema, values) {
  const evaluation = evaluateSheet(schema, values);
  const summary = schema.summary || {};
  const rawName = summary.name ? values[summary.name] : undefined;
  const rawSubtitle = summary.subtitle ? values[summary.subtitle] : undefined;
  const hitPoints = summary.hitPoints ? evaluation.resources[summary.hitPoints] : null;
  const summaryText = (value, fallback) => {
    if (!['string', 'number', 'boolean'].includes(typeof value)) return fallback;
    const text = String(value).trim();
    return text ? text.slice(0, 80) : fallback;
  };
  return {
    name: summaryText(rawName, schema.name),
    subtitle: summaryText(rawSubtitle, schema.name),
    level: summary.level ? evaluation.resolve(summary.level) : 0,
    hp: hitPoints?.current ?? 0,
    maxHp: hitPoints?.max ?? 0,
  };
}

export function getHiddenElementIds(schema) {
  return new Set(listSheetElements(schema).filter(({ section, element }) => section.gmOnly || element.gmOnly).map(({ element }) => element.id));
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
  };
  const projectedValues = {};
  for (const id of visibleIds) {
    if (values && hasOwn(values, id)) projectedValues[id] = clone(values[id]);
  }
  return { schema: projected, values: projectedValues };
}
