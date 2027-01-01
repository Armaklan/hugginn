import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rollFormula } from './dice.js';
import { evaluateFormula } from '../../shared/formula.js';
import {
  createInitialValues,
  getSheetSummary,
  listSheetElements,
  normalizeActiveStates,
  resolveActionRoll,
  resolveRollExpression,
  resolveTableRowRoll,
  validateActionParams,
  validateSheetSchema,
  validateSheetValues,
} from '../../shared/characterSheet.js';

const example = JSON.parse(fs.readFileSync(new URL('../../examples/qin.json', import.meta.url), 'utf8'));
const schema = validateSheetSchema(example);
const initial = createInitialValues(schema);

function sequence(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

function element(id) {
  const found = listSheetElements(schema).find((entry) => entry.element.id === id);
  assert.ok(found, `élément ${id} présent`);
  return found.element;
}

test('le template Qin déclare le système dQin et le conserve à la validation', () => {
  assert.equal(schema.diceSystems.length, 1);
  const system = schema.diceSystems[0];
  assert.equal(system.id, 'dQin');
  assert.deepEqual(system.dice.map((die) => [die.role, die.sides, die.min, die.color]), [
    ['yin', 10, 0, '#000000'],
    ['yang', 10, 0, '#ffffff'],
  ]);
  assert.equal(system.result, 'abs(yin - yang)');
});

test('les caractéristiques dérivées suivent les règles : Corps, Esprit, Équilibre, Résistance, Défense', () => {
  // Aspects par défaut (2 partout) : Corps 4, Esprit 4, Équilibre 0, Résistance 4, Défense 6.
  // Les computed ne sont pas stockés : on vérifie via les maxima de ressources qui les référencent.
  assert.equal(initial.souffle.current, 17, 'Équilibre 0 + Résistance 4 → 15 + 2 = 17 cases');
  assert.equal(initial.chi.current, 4, 'Équilibre 0 → Base du Chi 4');

  // Avec des aspects modifiés, les maxima suivent (Métal 5, Eau 5, Terre 5, Bois 1, Feu 1 :
  // Corps 10, Esprit 2, Équilibre 8, Résistance 10 → Souffle 11 + 2×4 = 19, Chi 1).
  const values = validateSheetValues(schema, { metal: 5, eau: 5, terre: 5, bois: 1, feu: 1 }, { base: initial });
  const summary = getSheetSummary(schema, values, []);
  const souffle = summary.resources.find((resource) => resource.id === 'souffle');
  const chi = summary.resources.find((resource) => resource.id === 'chi');
  assert.equal(souffle.max, 19, 'Équilibre 8 + Résistance 10 → 19 cases');
  assert.equal(chi.max, 1, 'Équilibre 8 → Base du Chi 1');
});

test('les formules de Souffle vital et de Chi reproduisent les tables officielles', () => {
  const souffleFormula = element('souffle').max.formula;
  const chiFormula = element('chi').max.formula;
  // Table du démokit : lignes = Équilibre (0, 1-2, 3-5, 6-8), colonnes = Résistance (2, 3-4, 5-7, 8-9, 10).
  const official = [
    [0, [15, 17, 19, 21, 23]],
    [1, [17, 19, 21, 23, 25]],
    [3, [13, 15, 17, 19, 21]],
    [6, [11, 13, 15, 17, 19]],
  ];
  const resistanceBands = [[2], [3, 4], [5, 6, 7], [8, 9], [10]];
  const equilibreBands = [[0], [1, 2], [3, 4, 5], [6, 7, 8]];
  for (const [bandIndex, [eqStart, row]] of official.entries()) {
    for (const equilibre of equilibreBands[bandIndex]) {
      for (const [columnIndex, expected] of row.entries()) {
        for (const resistance of resistanceBands[columnIndex]) {
          const got = evaluateFormula(souffleFormula, (name) => ({ equilibre, resistance })[name]);
          assert.equal(got, expected, `Souffle Équilibre ${equilibre} / Résistance ${resistance}`);
        }
      }
    }
  }
  const chiOfficial = [[0, 4], [1, 3], [3, 2], [6, 1]];
  for (const [bandIndex, [eqStart, expected]] of chiOfficial.entries()) {
    for (const equilibre of equilibreBands[bandIndex]) {
      // Multiplicateur à 1 : la base seule reproduit la table officielle.
      const got = evaluateFormula(chiFormula, (name) => ({ equilibre, chi_multiplicateur: 1 })[name]);
      assert.equal(got, expected, `Chi Équilibre ${equilibre}`);
    }
  }
});

test('le multiplicateur Chi influence le maximum de Chi (règle simplifiée des talents)', () => {
  const chiMax = (values) => getSheetSummary(schema, values, []).resources.find((resource) => resource.id === 'chi').max;

  // Aspects par défaut : Équilibre 0 → base 4.
  assert.equal(chiMax(validateSheetValues(schema, { chi_multiplicateur: 2 }, { base: initial })), 8, 'base 4 × 2');
  assert.equal(chiMax(validateSheetValues(schema, { chi_multiplicateur: 1.5 }, { base: initial })), 6, 'base 4 × 1,5 (décimales acceptées)');
  assert.equal(chiMax(validateSheetValues(schema, { chi_multiplicateur: 0 }, { base: initial })), 0, 'multiplicateur nul → plus de Chi');

  // Combiné avec des aspects déséquilibrés : Équilibre 8 → base 1 × 3 = 3.
  const cumule = validateSheetValues(schema, { metal: 5, eau: 5, terre: 5, bois: 1, feu: 1, chi_multiplicateur: 3 }, { base: initial });
  assert.equal(chiMax(cumule), 3, 'base 1 × 3');
});

test('les boutons des Aspects lancent dQin + aspect + malus', () => {
  const values = validateSheetValues(schema, { metal: 4 }, { base: initial });
  const formula = resolveRollExpression(element('metal').roll, schema, values);
  assert.equal(formula, 'dQin+4+0');
  const roll = rollFormula(formula.replace(/\s+/g, ''), { systems: schema.diceSystems, random: sequence([7, 3]) });
  assert.equal(roll.total, 8, 'différence 4 + Métal 4');
  assert.deepEqual(roll.results, [7, 3]);
});

test('les jets de ligne des Talents et des Armes résolvent aspect et niveau', () => {
  const talents = element('talents');
  const talentRow = Object.fromEntries(talents.columns.map((column) => [column.id, column.default]));
  talentRow.talent_aspect = 'metal';
  talentRow.talent_niveau = 3;
  const talentFormula = resolveTableRowRoll(talents.roll.expression, talents, talentRow, schema, initial);
  assert.equal(talentFormula, 'dQin+2+3+0');

  const armes = element('armes');
  const armeRow = Object.fromEntries(armes.columns.map((column) => [column.id, column.default]));
  armeRow.arme_aspect = 'eau';
  armeRow.arme_talent = 2;
  const armeFormula = resolveTableRowRoll(armes.roll.expression, armes, armeRow, schema, initial);
  assert.equal(armeFormula, 'dQin+2+2+0');
  const roll = rollFormula(armeFormula.replace(/\s+/g, ''), { systems: schema.diceSystems, random: sequence([9, 1]) });
  assert.equal(roll.total, 12, 'différence 8 + Eau 2 + talent 2');
});

test('l’action Test de talent combine aspect, talent, modificateur et malus d’états', () => {
  const action = schema.actions.find((entry) => entry.id === 'test_talent');
  assert.ok(action);
  const params = validateActionParams(action, { aspect: 'metal', talent: 3, modificateur: 1 });
  assert.equal(resolveActionRoll(action, params, schema, initial), 'dQin+2+3+1+0');

  // Blessure grave (−3) + Épuisé (−2) : les deltas se cumulent sur le malus général.
  const states = normalizeActiveStates(schema, ['blessure_grave', 'epuise']);
  const withStates = resolveActionRoll(action, validateActionParams(action, { aspect: 'metal', talent: 3, modificateur: 0 }), schema, initial, states);
  assert.equal(withStates.replace(/\s+/g, ''), 'dQin+2+3+0-5');
  const roll = rollFormula(withStates.replace(/\s+/g, ''), { systems: schema.diceSystems, random: sequence([7, 3]) });
  assert.equal(roll.total, 4, 'différence 4 + (Métal 2 + talent 3 − malus 5) = 4');
});

test('le jet brut dQin applique différence absolue, critiques et double 0', () => {
  const action = schema.actions.find((entry) => entry.id === 'jet_yin_yang');
  assert.equal(action.expression, 'dQin');
  const systems = schema.diceSystems;

  const simple = rollFormula('dQin', { systems, random: sequence([7, 3]) });
  assert.equal(simple.total, 4);
  assert.deepEqual(simple.flags.map((flag) => flag.id), ['yin-dominant']);

  const critique = rollFormula('dQin', { systems, random: sequence([5, 5]) });
  assert.equal(critique.total, 0);
  assert.deepEqual(critique.flags.map((flag) => flag.id), ['critique']);

  const maladresse = rollFormula('dQin', { systems, random: sequence([0, 0]) });
  assert.equal(maladresse.total, 0, 'le double 0 vaut 0, pas 20');
  assert.deepEqual(maladresse.flags.map((flag) => flag.id), ['maladresse']);

  const zeroContreCinq = rollFormula('dQin', { systems, random: sequence([0, 5]) });
  assert.equal(zeroContreCinq.total, 5, 'le 0 vaut bien 0 : |0 − 5| = 5');
});
