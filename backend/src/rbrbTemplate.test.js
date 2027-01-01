import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rollDice } from './dice.js';
import {
  createInitialValues,
  listSheetElements,
  resolveActionRoll,
  resolveRollExpression,
  resolveTableRowRoll,
  validateActionParams,
  validateSheetSchema,
  validateSheetValues,
} from '../../shared/characterSheet.js';

const example = JSON.parse(fs.readFileSync(new URL('../../examples/lames-cruelles-sang-vertueux.json', import.meta.url), 'utf8'));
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

test('le template RBRB résout les boutons des arts et compétences en g1', () => {
  const values = validateSheetValues(schema, { arts_externes: 3, meditation: 2 }, { base: initial });
  const artFormula = resolveRollExpression(element('arts_externes').roll, schema, values);
  const skillFormula = resolveRollExpression(element('meditation').roll, schema, values);
  assert.equal(artFormula, '3d10g1');
  assert.equal(skillFormula, '2d10g1');
  assert.equal(rollDice(artFormula, sequence([4, 9, 7])).total, 9);
  assert.equal(rollDice(skillFormula, sequence([4, 9])).total, 9);
});

test('le template RBRB propose le jet 2d10l1 et un réservoir manuel pour les cas particuliers', () => {
  const zero = schema.actions.find((action) => action.id === 'test_rang_zero');
  assert.ok(zero);
  assert.equal(zero.expression, '2d10l1');
  assert.equal(rollDice(zero.expression, sequence([9, 2])).total, 2);

  const manual = schema.actions.find((action) => action.id === 'test_reservoir_manuel');
  assert.ok(manual);
  assert.throws(() => validateActionParams(manual, { des: 0 }), /minimum 1/);
  const params = validateActionParams(manual, { des: 4 });
  const formula = resolveActionRoll(manual, params, schema, initial);
  assert.equal(formula, '4d10g1');
  assert.equal(rollDice(formula, sequence([3, 8, 5, 6])).total, 8);
});

test('les jets des armes et des spécialisations libres utilisent leur rang résolu', () => {
  const values = validateSheetValues(schema, { arts_internes: 2 }, { base: initial });
  const weapons = element('armes');
  const weaponRow = Object.fromEntries(weapons.columns.map((column) => [column.id, column.default]));
  weaponRow.arme_art = 'arts_internes';
  const weaponFormula = resolveTableRowRoll(weapons.roll.expression, weapons, weaponRow, schema, values);
  assert.equal(weaponFormula, '2d10g1');

  const free = element('competences_libres');
  const freeRow = Object.fromEntries(free.columns.map((column) => [column.id, column.default]));
  freeRow.libre_rang = 3;
  const freeFormula = resolveTableRowRoll(free.roll.expression, free, freeRow, schema, values);
  assert.equal(freeFormula, '3d10g1');
});

test('un réservoir RBRB vide est refusé au lieu de devenir silencieusement 1d10', () => {
  const formula = resolveRollExpression(element('arts_externes').roll, schema, initial);
  assert.equal(formula, '0d10g1');
  assert.throws(() => rollDice(formula), /au moins 1/);
});
