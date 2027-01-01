import { randomInt } from 'node:crypto';
import { evaluateFormula } from '../../shared/formula.js';
import { SYSTEM_TOKEN_PATTERN } from '../../shared/diceSystems.js';

const MAX_DICE = 50;
const MIN_SIDES = 2;
const MAX_SIDES = 1000;
/** Plafond de sécurité des relances d'un dé explosif à répétition (atteindre
 *  100 maximums d'affilée est négligable, mais la boucle doit rester bornée). */
export const MAX_EXPLOSION_ROLLS = 100;
const INVALID_FORMULA = 'Formule invalide. Exemples : 1d20, 2d6+3, 3d10g1, 3d10l2, 3d10>7, 3d10<6, 1d6e (explosif), 1d6E (explosif à répétition), 1d10#ff0000 (couleur imposée)';
const LIMITS = `Le jet doit contenir au maximum ${MAX_DICE} dés, entre ${MIN_SIDES} et ${MAX_SIDES} faces`;

function formulaError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

/**
 * Lance un dé et applique l'explosion éventuelle. Retourne tous les résultats
 * du dé, relances comprises :
 * - 'once' (suffixe « e ») : si le dé indique son maximum, on le relance UNE
 *   fois et on ajoute le résultat (la relance n'est pas explosive) ;
 * - 'repeat' (suffixe « E ») : tant que le maximum sort, on relance et on
 *   ajoute, la relance étant explosive elle aussi (plafonné à
 *   MAX_EXPLOSION_ROLLS lancers par dé).
 * `random` suit la signature de crypto.randomInt (min inclus, max exclus).
 */
function rollDieResults(sides, explosive, random) {
  const results = [random(1, sides + 1)];
  if (explosive === 'once') {
    if (results[0] === sides) results.push(random(1, sides + 1));
    return results;
  }
  if (explosive === 'repeat') {
    while (results[results.length - 1] === sides && results.length < MAX_EXPLOSION_ROLLS) {
      results.push(random(1, sides + 1));
    }
  }
  return results;
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Analyse le suffixe facultatif d'un groupe : explosion, conservation,
 *  comptage et couleur imposée (« #rrggbb », en fin de suffixe). */
function parseDiceSuffix(suffix, count) {
  let rest = suffix;
  let color;
  const colorMatch = /#([0-9a-fA-F]{6})$/.exec(rest);
  if (colorMatch) {
    color = `#${colorMatch[1].toLowerCase()}`;
    rest = rest.slice(0, -7);
  }
  let explosive = null;
  if (rest[0] === 'e' || rest[0] === 'E') {
    explosive = rest[0] === 'e' ? 'once' : 'repeat';
    rest = rest.slice(1);
  }
  if (!rest) return { explosive, ...(color ? { color } : {}) };

  const keep = /^([gl])(\d{1,2})$/i.exec(rest);
  if (keep) {
    const operand = Number(keep[2]);
    if (operand < 1 || operand > count) {
      throw formulaError(`Formule invalide : le nombre de dés conservés doit être entre 1 et ${count}`);
    }
    return { explosive, ...(color ? { color } : {}), operator: keep[1].toLowerCase(), operand };
  }
  const comparison = /^([<>])(\d{1,4})$/.exec(rest);
  if (comparison) return { explosive, ...(color ? { color } : {}), operator: comparison[1], operand: Number(comparison[2]) };
  throw formulaError(INVALID_FORMULA);
}

/** Sélectionne les dés conservés, avec un tri stable en cas d'égalité. */
function keptDice(results, operator, operand) {
  return results
    .map((value, index) => ({ value, index }))
    .sort((a, b) => operator === 'g'
      ? b.value - a.value || a.index - b.index
      : a.value - b.value || a.index - b.index)
    .slice(0, operand);
}

export function rollDice(formula = '1d20', random = randomInt) {
  const normalized = String(formula).trim().replace(/\s+/g, '');
  if (!normalized) throw formulaError(INVALID_FORMULA);

  // Découpe la formule en termes signés : groupes de dés (2d6, 1d6e, 3d10g1,
  // 3d10>7) ou constantes (+3). Le flag "y" (sticky) impose que chaque terme
  // commence exactement où le précédent s'est terminé. Les suffixes « e »/« E »
  // restent sensibles à la casse ; « g »/« l » conservent les plus hauts/bas.
  const terms = [];
  const termPattern = /([+-]?)(?:(\d{0,2})d(\d{1,4})([eE]?(?:(?:g|l)\d{1,2}|[<>]\d{1,4})?(?:#[0-9a-fA-F]{6})?)|(\d{1,4}))/yi;
  let index = 0;
  while (index < normalized.length) {
    termPattern.lastIndex = index;
    const match = termPattern.exec(normalized);
    if (!match) throw formulaError(INVALID_FORMULA);
    const sign = match[1] === '-' ? -1 : 1;
    // Hors premier terme, un opérateur + ou - est obligatoire (refuse "1d6d8" ou "123d6").
    if (terms.length > 0 && !match[1]) throw formulaError(INVALID_FORMULA);
    if (match[3] !== undefined) {
      const count = Number(match[2] || 1);
      if (count < 1) throw formulaError('Formule invalide : le nombre de dés doit être au moins 1');
      const { explosive, operator, operand, color } = parseDiceSuffix(match[4] || '', count);
      terms.push({
        kind: 'dice',
        sign,
        count,
        sides: Number(match[3]),
        explosive,
        ...(color ? { color } : {}),
        ...(operator ? { operator, operand } : {}),
      });
    } else {
      terms.push({ kind: 'constant', sign, value: Number(match[5]) });
    }
    index = termPattern.lastIndex;
  }
  if (!terms.some((term) => term.kind === 'dice')) throw formulaError(INVALID_FORMULA);

  const groups = [];
  let modifier = 0;
  let totalDice = 0;
  for (const term of terms) {
    if (term.kind === 'constant') {
      modifier += term.sign * term.value;
      continue;
    }
    totalDice += term.count;
    if (totalDice > MAX_DICE || term.sides < MIN_SIDES || term.sides > MAX_SIDES) throw formulaError(LIMITS);
    // results contient tous les lancers du groupe, relances explosives comprises.
    // Les opérateurs de conservation/comptage ne suppriment pas ces résultats bruts :
    // ils restent ainsi disponibles pour le détail et l'animation 3D.
    const results = [];
    for (let die = 0; die < term.count; die += 1) {
      results.push(...rollDieResults(term.sides, term.explosive, random));
    }
    const group = {
      count: term.count,
      sides: term.sides,
      sign: term.sign,
      results,
      ...(term.explosive ? { explosive: term.explosive } : {}),
      ...(term.color ? { color: term.color } : {}),
    };
    if (term.operator === 'g' || term.operator === 'l') {
      const kept = keptDice(results, term.operator, term.operand);
      group.operator = term.operator;
      group.operand = term.operand;
      group.keptResults = kept.map((entry) => entry.value);
      group.total = sum(group.keptResults);
    } else if (term.operator === '>' || term.operator === '<') {
      group.operator = term.operator;
      group.operand = term.operand;
      group.matchedResults = results.filter((value) => term.operator === '>' ? value > term.operand : value < term.operand);
      group.total = group.matchedResults.length;
    }
    groups.push(group);
  }

  const results = groups.flatMap((group) => group.results);
  const diceTotal = groups.reduce((total, group) => total + group.sign * (group.total ?? sum(group.results)), 0);
  const canonical = terms
    .map((term, position) => {
      const suffix = term.kind === 'dice'
        ? `${term.explosive === 'once' ? 'e' : term.explosive === 'repeat' ? 'E' : ''}${term.operator ? `${term.operator}${term.operand}` : ''}${term.color || ''}`
        : '';
      const body = term.kind === 'dice' ? `${term.count}d${term.sides}${suffix}` : term.value;
      return `${term.sign < 0 ? '-' : position > 0 ? '+' : ''}${body}`;
    })
    .join('');

  return {
    formula: canonical,
    groups,
    results,
    modifier,
    total: diceTotal + modifier,
  };
}

/**
 * Lance un système de dés déclaratif (validé par shared/diceSystems.js) et
 * interprète le résultat : chaque rôle résout vers la somme de ses dés dans
 * les formules `result` et `when` (parseur sans eval de formula.js). Les
 * groupes portent rôle, couleur et marquage « zeroBased » (faces 0..N-1)
 * pour le détail et l'animation 3D côté client.
 */
function rollSystemDice(system, modifier, random) {
  const groups = [];
  const values = new Map();
  for (const die of system.dice) {
    const results = [];
    for (let index = 0; index < die.count; index += 1) {
      // random suit crypto.randomInt (min inclus, max exclus) : min=1 donne
      // des faces 1..N, min=0 des faces 0..N-1 (le 0 de Qin vaut bien 0).
      results.push(random(die.min, die.min + die.sides));
    }
    values.set(die.role, (values.get(die.role) || 0) + sum(results));
    groups.push({
      count: die.count,
      sides: die.sides,
      sign: 1,
      results,
      role: die.role,
      ...(die.min === 0 ? { zeroBased: true } : {}),
      ...(die.color ? { color: die.color } : {}),
      ...(die.label ? { label: die.label } : {}),
    });
  }
  const resolve = (name) => {
    if (!values.has(name)) throw formulaError(`référence inconnue « ${name} »`);
    return values.get(name);
  };
  const evaluate = (source, what) => {
    try {
      return evaluateFormula(source, resolve);
    } catch (error) {
      throw formulaError(`Système « ${system.id} » (${what}) : ${error.message}`);
    }
  };
  const total = evaluate(system.result, 'résultat');
  const flags = [];
  for (const flag of system.flags || []) {
    if (evaluate(flag.when, `drapeau ${flag.id}`) !== 0) flags.push({ id: flag.id, label: flag.label });
  }
  return {
    formula: `${system.id}${modifier > 0 ? `+${modifier}` : modifier < 0 ? String(modifier) : ''}`,
    system: system.id,
    groups,
    results: groups.flatMap((group) => group.results),
    modifier,
    total: total + modifier,
    ...(flags.length ? { flags } : {}),
  };
}

/**
 * Point d'entrée unique des jets, conscient des systèmes de dés de la
 * campagne. Une formule qui commence par le jeton d'un système connu suivi
 * d'un modificateur facultatif (ex. « dQin », « dQin+2 », « dQin-1 ») est
 * lancée selon sa définition déclarative ; tout le reste suit le parseur
 * classique. `systems` vient de l'état de la salle, jamais du client : le
 * serveur reste l'autorité.
 */
export function rollFormula(formula, { systems = [], random = randomInt } = {}) {
  const normalized = String(formula ?? '').trim().replace(/\s+/g, '');
  // Les identifiants connus sont essayés du plus long au plus court : un id
  // préfixe d'un autre (« dQin » / « dQinAvance ») ne masque pas le bon système,
  // et le modificateur n'est pas avalé par l'identifiant (qui peut contenir « - »).
  const known = systems
    .filter((entry) => entry && typeof entry.id === 'string' && entry.id)
    .sort((a, b) => b.id.length - a.id.length);
  const lower = normalized.toLowerCase();
  for (const system of known) {
    if (!lower.startsWith(system.id.toLowerCase())) continue;
    const rest = normalized.slice(system.id.length);
    // Modificateurs signés en chaîne (ex. « +2-1 ») : les expressions de
    // fiches résolues produisent souvent plusieurs termes (« dQin+2+0 »).
    if (rest && !/^([+-]\d{1,4})+$/.test(rest)) continue;
    const modifier = rest
      ? (rest.match(/[+-]\d{1,4}/g) || []).reduce((total, part) => total + Number(part), 0)
      : 0;
    return rollSystemDice(system, modifier, random);
  }
  // Un jeton en « d » + lettre sans système correspondant : erreur explicite
  // (une formule classique a toujours des chiffres autour du « d »).
  const token = SYSTEM_TOKEN_PATTERN.exec(normalized);
  if (token) throw formulaError(`Système de dés « ${token[1]} » inconnu dans cette campagne`);
  return rollDice(normalized, random);
}
