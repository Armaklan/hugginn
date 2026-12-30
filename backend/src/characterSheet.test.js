import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rollDice } from './dice.js';
import {
  createInitialValues, evaluateSheet, getSheetSummary, projectSheetData,
  resolveRollExpression, validateSheetSchema, validateSheetValues,
} from '../../shared/characterSheet.js';

const example = JSON.parse(fs.readFileSync(new URL('../../examples/fabula-ultima.json', import.meta.url), 'utf8'));
const schema = validateSheetSchema(example);

function initial() {
  return createInitialValues(schema);
}

test('le template Fabula valide les dés, les ressources, les formules et les jets', () => {
  const values = initial();
  const evaluation = evaluateSheet(schema, values);
  assert.equal(values.dex, 8);
  assert.deepEqual(schema.sections.find((section) => section.id === 'attributs').elements[0].options.map((option) => option.label), ['d6', 'd8', 'd10', 'd12']);
  assert.deepEqual(evaluation.resources.pv, { current: 45, min: 0, max: 45 });
  assert.deepEqual(evaluation.resources.pm, { current: 45, min: 0, max: 45 });
  assert.deepEqual(evaluation.resources.pi, { current: 6, min: 0, max: 6 });
  assert.equal(evaluation.resources.fabula.current, 0);
  assert.equal(evaluation.computed.defense, 8);
  assert.equal(evaluation.computed.crise, 22);
  assert.equal(resolveRollExpression(schema.actions[0].expression, schema, values), '1d8 + 1d8');
  const negativeRoll = resolveRollExpression('2d6 + {init_mod}', schema, { ...values, init_mod: -2 });
  assert.equal(negativeRoll, '2d6 - 2');
  assert.doesNotThrow(() => rollDice(negativeRoll));
  assert.deepEqual(getSheetSummary(schema, { ...values, name: 'Lyra' }), {
    name: 'Lyra', subtitle: 'Fabula Ultima', level: 5, hp: 45, maxHp: 45,
  });
});

test('les select conservent le type scalaire et refusent les conversions implicites', () => {
  const raw = {
    format: 'hugginn.character-sheet', version: 1, id: 'types', name: 'Types',
    sections: [{ id: 'main', title: 'Main', elements: [
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 6, label: 'd6' }, { value: 8, label: 'd8' }, { value: 12, label: 'd12' }] },
      { id: 'rang', label: 'Rang', type: 'select', default: 'recrue', options: [{ value: 'recrue', label: 'Recrue' }, { value: 'veteran', label: 'Vétéran' }] },
      { id: 'actif', label: 'Actif', type: 'boolean', default: false },
      { id: 'niveau', label: 'Niveau', type: 'number', default: 1, integer: true },
    ] }],
  };
  const typed = validateSheetSchema(raw);
  const values = createInitialValues(typed);
  const updated = validateSheetValues(typed, { dex: 12, rang: 'veteran', actif: true, niveau: 2 }, { base: values });
  assert.equal(updated.dex, 12);
  assert.equal(updated.rang, 'veteran');
  assert.equal(updated.actif, true);
  assert.equal(updated.niveau, 2);
  for (const patch of [{ dex: '12' }, { dex: 10 }, { rang: 'inconnu' }, { actif: 'true' }, { niveau: '2' }, { niveau: 1.5 }]) {
    assert.throws(() => validateSheetValues(typed, patch, { base: values }), (error) => error.status === 400);
  }
});

test('les maximums et courants sont recalculés puis bornés sans mutation partielle', () => {
  const values = initial();
  const increased = validateSheetValues(schema, { pui: 10, pv: { current: 999 } }, { base: values });
  assert.equal(evaluateSheet(schema, increased).resources.pv.max, 55);
  assert.equal(increased.pv.current, 55);
  assert.equal(evaluateSheet(schema, increased).computed.crise, 27);
  const decreased = validateSheetValues(schema, { pui: 6 }, { base: increased });
  assert.equal(evaluateSheet(schema, decreased).resources.pv.max, 35);
  assert.equal(decreased.pv.current, 35);
  assert.throws(() => validateSheetValues(schema, { pui: 7 }, { base: values }), /options/);
  assert.equal(values.pui, 8);
  assert.equal(values.pv.current, 45);
});

test('les tables valident chaque cellule et complètent les défauts de colonne', () => {
  const values = initial();
  const updated = validateSheetValues(schema, {
    classes: [{ classe_nom: 'Guerrier', classe_niveau: 3 }, { classe_nom: 'Arcaniste' }],
  }, { base: values });
  assert.deepEqual(updated.classes[0], { classe_nom: 'Guerrier', classe_niveau: 3 });
  assert.deepEqual(updated.classes[1], { classe_nom: 'Arcaniste', classe_niveau: 0 });
  assert.throws(() => validateSheetValues(schema, { classes: [{ classe_nom: 'Guerrier', classe_niveau: 11 }] }, { base: values }), /maximum 10/);
  assert.throws(() => validateSheetValues(schema, { liens: Array.from({ length: 7 }, () => ({})) }, { base: values }), /lignes attendues/);
});

test('les champs requis sont contrôlés à la sauvegarde', () => {
  const values = initial();
  assert.throws(() => validateSheetValues(schema, { name: '  ' }, { base: values }), /requis/);
  assert.equal(validateSheetValues(schema, { name: '' }, { base: values, enforceRequired: false }).name, '');
});

test('les schémas invalides, injections et références circulaires sont refusés', () => {
  assert.throws(() => validateSheetSchema({ ...example, format: 'autre' }), /format/);
  assert.throws(() => validateSheetSchema({ ...example, sections: [{ id: 'x', title: 'X', elements: [{ id: 'a', label: 'A', type: 'number' }, { id: 'a', label: 'Bis', type: 'text' }] }] }), /dupliqué/);
  const injection = structuredClone(example);
  injection.sections[3].elements[0].formula = 'globalThis.process.exit()';
  assert.throws(() => validateSheetSchema(injection), (error) => error.status === 400);
  const cycle = {
    format: 'hugginn.character-sheet', version: 1, id: 'cycle', name: 'Cycle',
    sections: [{ id: 'main', title: 'Main', elements: [
      { id: 'a', label: 'A', type: 'computed', formula: 'b + 1' },
      { id: 'b', label: 'B', type: 'computed', formula: 'a + 1' },
    ] }],
  };
  assert.throws(() => validateSheetSchema(cycle), /circulaire/i);
  const hiddenDependency = structuredClone(example);
  hiddenDependency.sections[3].elements[0].formula = 'dex + gm_notes';
  assert.throws(() => validateSheetSchema(hiddenDependency), /MJ/);
});

test('un résumé de niveau devenu non numérique est refusé proprement', () => {
  const typed = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'niveau-type', name: 'Niveau typé',
    summary: { level: 'choix' },
    sections: [{ id: 'main', title: 'Main', elements: [
      { id: 'choix', label: 'Choix', type: 'select', default: 1, options: [{ value: 1, label: 'Un' }, { value: 'texte', label: 'Texte' }] },
    ] }],
  });
  const values = createInitialValues(typed);
  assert.throws(() => validateSheetValues(typed, { choix: 'texte' }, { base: values }), /numérique/);
});

test('la projection joueur retire les sections, valeurs et actions réservées au MJ', () => {
  const values = { ...initial(), gm_notes: 'Secret' };
  const player = projectSheetData(schema, values, false);
  assert.equal(player.schema.sections.some((section) => section.id === 'mj'), false);
  assert.equal(player.values.gm_notes, undefined);
  assert.equal(JSON.stringify(player).includes('Secret'), false);
  const gm = projectSheetData(schema, values, true);
  assert.equal(gm.values.gm_notes, 'Secret');
  assert.equal(gm.schema.sections.some((section) => section.id === 'mj'), true);
});
