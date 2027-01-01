import { evaluateFormula } from './formula.js';

export const MAX_DICE_SYSTEMS = 20;
export const MAX_SYSTEM_DICE = 10;
export const MAX_SYSTEM_DICE_TOTAL = 50;
export const MAX_SYSTEM_FLAGS = 10;

/** Jeton de système dans une formule : « dQin », « dQin+2 », « dQin-1 ».
 *  Un « d » suivi d'une lettre ne peut pas être une formule classique
 *  (qui exige des chiffres autour du « d »), il n'y a donc jamais d'ambiguïté.
 *  L'identifiant est non glouton pour isoler le modificateur dans les messages
 *  d'erreur (la résolution effective essaie les identifiants connus). */
export const SYSTEM_TOKEN_PATTERN = /^([dD][A-Za-z][A-Za-z0-9_-]*?)([+-]\d{1,4})?$/;

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SYSTEM_ID_PATTERN = /^[dD][A-Za-z][A-Za-z0-9_-]{0,62}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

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

function integer(value, path, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(path, `entier entre ${min} et ${max} attendu`);
  }
  return value;
}

function identifier(value, path) {
  const id = string(value, path, { max: 64 });
  if (!ID_PATTERN.test(id)) fail(path, 'identifiant invalide (lettre initiale, puis lettres, chiffres, _ ou -)');
  return id;
}

function hexColor(value, path) {
  const color = string(value, path, { max: 7 });
  if (!HEX_COLOR_PATTERN.test(color)) fail(path, 'couleur hexadécimale #rrggbb attendue');
  return color.toLowerCase();
}

/**
 * Vérifie la syntaxe d'une formule et que ses références sont des rôles
 * déclarés. L'évaluation se fait avec des valeurs factices (1) : seul le
 * parseur sans eval de shared/formula.js est exercé, jamais un calcul réel.
 */
function checkFormula(source, roles, path) {
  const text = string(source, path, { max: 500 });
  const unknown = new Set();
  try {
    evaluateFormula(text, (name) => {
      if (!roles.has(name)) unknown.add(name);
      return 1;
    });
  } catch (error) {
    fail(path, String(error.message || error).replace(/^Formule invalide : /, ''));
  }
  if (unknown.size) {
    fail(path, `référence(s) inconnue(s) : ${[...unknown].join(', ')} (rôles déclarés : ${[...roles].join(', ') || 'aucun'})`);
  }
}

/**
 * Valide et normalise un système de dés déclaratif :
 * {
 *   id: 'dQin',                    // jeton utilisable dans les formules
 *   label: 'Qin — Yin/Yang',       // facultatif (défaut : id)
 *   dice: [                        // 1 à 10 groupes de dés
 *     { role: 'yin', count: 1, sides: 10, min: 0, color: '#000000', label: 'Yin' }
 *   ],
 *   result: 'abs(yin - yang)',     // formule sur les rôles (somme des dés du rôle)
 *   flags: [                       // facultatif : drapeaux affichés si « when » != 0
 *     { id: 'critique', label: 'Réussite critique', when: '(yin == yang) * (yin > 0)' }
 *   ]
 * }
 * `min` vaut 1 (défaut, faces 1..N) ou 0 (faces 0..N-1, ex. les d10 de Qin).
 * Les formules utilisent le parseur arithmétique sans eval de formula.js :
 * opérations + - * / %, comparaisons (== != < <= > >=, valent 1 ou 0),
 * fonctions floor/ceil/round/abs/min/max/clamp/if. La multiplication sert
 * de « et » logique entre comparaisons.
 * Les champs source/sourceTemplateId/sourceTemplateName (provenance en état
 * de salle) sont préservés s'ils sont présents.
 */
export function validateDiceSystem(raw, path = 'system') {
  const input = object(raw, path);
  const id = string(input.id, `${path}.id`, { max: 64 });
  if (!SYSTEM_ID_PATTERN.test(id)) {
    fail(`${path}.id`, 'identifiant invalide : « d » suivi d’une lettre, puis lettres, chiffres, _ ou - (ex. dQin)');
  }
  const label = input.label === undefined ? id : string(input.label, `${path}.label`, { max: 80 });
  if (!Array.isArray(input.dice) || input.dice.length < 1 || input.dice.length > MAX_SYSTEM_DICE) {
    fail(`${path}.dice`, `tableau de 1 à ${MAX_SYSTEM_DICE} groupes de dés attendu`);
  }
  const roles = new Set();
  let totalDice = 0;
  const dice = input.dice.map((dieRaw, index) => {
    const diePath = `${path}.dice[${index}]`;
    const die = object(dieRaw, diePath);
    const role = identifier(die.role, `${diePath}.role`);
    if (roles.has(role)) fail(`${diePath}.role`, `rôle dupliqué « ${role} »`);
    roles.add(role);
    const count = die.count === undefined ? 1 : integer(die.count, `${diePath}.count`, 1, 10);
    const sides = integer(die.sides, `${diePath}.sides`, 2, 1000);
    const min = die.min === undefined ? 1 : integer(die.min, `${diePath}.min`, 0, 1);
    totalDice += count;
    return {
      role,
      count,
      sides,
      min,
      ...(die.color !== undefined ? { color: hexColor(die.color, `${diePath}.color`) } : {}),
      ...(die.label !== undefined ? { label: string(die.label, `${diePath}.label`, { max: 40 }) } : {}),
    };
  });
  if (totalDice > MAX_SYSTEM_DICE_TOTAL) fail(`${path}.dice`, `${MAX_SYSTEM_DICE_TOTAL} dés maximum au total`);
  const result = string(input.result, `${path}.result`, { max: 500 });
  checkFormula(result, roles, `${path}.result`);
  let flags = [];
  if (input.flags !== undefined) {
    if (!Array.isArray(input.flags) || input.flags.length > MAX_SYSTEM_FLAGS) {
      fail(`${path}.flags`, `tableau de ${MAX_SYSTEM_FLAGS} drapeaux maximum attendu`);
    }
    const flagIds = new Set();
    flags = input.flags.map((flagRaw, index) => {
      const flagPath = `${path}.flags[${index}]`;
      const flag = object(flagRaw, flagPath);
      const flagId = identifier(flag.id, `${flagPath}.id`);
      if (flagIds.has(flagId)) fail(`${flagPath}.id`, `identifiant dupliqué « ${flagId} »`);
      flagIds.add(flagId);
      const flagLabel = string(flag.label, `${flagPath}.label`, { max: 80 });
      const when = string(flag.when, `${flagPath}.when`, { max: 500 });
      checkFormula(when, roles, `${flagPath}.when`);
      return { id: flagId, label: flagLabel, when };
    });
  }
  const system = { id, label, dice, result, flags };
  // Provenance (état de salle) : conservée pour réconcilier les contributions
  // des templates ; absente des déclarations dans les templates de fiches.
  if (input.source === 'manual' || input.source === 'template') system.source = input.source;
  if (typeof input.sourceTemplateId === 'string' && input.sourceTemplateId) {
    system.sourceTemplateId = input.sourceTemplateId.slice(0, 80);
  }
  if (typeof input.sourceTemplateName === 'string' && input.sourceTemplateName) {
    system.sourceTemplateName = input.sourceTemplateName.slice(0, 80);
  }
  return system;
}

/** Valide une liste de systèmes avec unicité des identifiants (insensible à la casse). */
export function validateDiceSystemList(input, path = 'diceSystems') {
  if (!Array.isArray(input) || input.length > MAX_DICE_SYSTEMS) {
    fail(path, `tableau de ${MAX_DICE_SYSTEMS} systèmes maximum attendu`);
  }
  const ids = new Set();
  return input.map((raw, index) => {
    const system = validateDiceSystem(raw, `${path}[${index}]`);
    const key = system.id.toLowerCase();
    if (ids.has(key)) fail(`${path}[${index}].id`, `identifiant dupliqué « ${system.id} »`);
    ids.add(key);
    return system;
  });
}

/**
 * Assainit une liste stockée (migration à la lecture de salle) : les entrées
 * invalides ou dupliquées sont silencieusement ignorées.
 */
export function sanitizeDiceSystems(input) {
  if (!Array.isArray(input)) return [];
  const systems = [];
  const ids = new Set();
  for (const raw of input.slice(0, MAX_DICE_SYSTEMS)) {
    try {
      const system = validateDiceSystem(raw, 'diceSystems');
      const key = system.id.toLowerCase();
      if (ids.has(key)) continue;
      ids.add(key);
      systems.push(system);
    } catch {
      // Entrée invalide ignorée à la lecture, comme les autres migrations.
    }
  }
  return systems;
}
