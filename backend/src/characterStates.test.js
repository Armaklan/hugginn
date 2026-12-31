import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createInitialValues, evaluateSheet, getSheetSummary, normalizeActiveStates, projectSheetData,
  resolveActionRoll, resolveRollExpression, validateActionParams, validateSheetSchema,
} from '../../shared/characterSheet.js';

const example = JSON.parse(fs.readFileSync(new URL('../../examples/fabula-ultima.json', import.meta.url), 'utf8'));
const schema = validateSheetSchema(example);

function initial() {
  return createInitialValues(schema);
}

test('le template Fabula déclare ses états et son action paramétrée', () => {
  assert.deepEqual(schema.states.map((state) => state.id), ['ralenti', 'etourdi', 'affaibli', 'traumatise', 'enrage', 'empoisonne']);
  assert.deepEqual(schema.states.find((state) => state.id === 'enrage').modifiers, [
    { target: 'dex', delta: -2 },
    { target: 'intu', delta: -2 },
  ]);
  const action = schema.actions.find((entry) => entry.id === 'test_attribut');
  assert.ok(action, 'action test_attribut présente');
  assert.deepEqual(action.params.map((param) => param.id), ['attr1', 'attr2', 'bonus']);
  // optionsFrom résolu : les options sont les éléments de la section attributs.
  assert.deepEqual(action.params[0].options.map((option) => option.value), ['dex', 'intu', 'pui', 'vol']);
  assert.equal(action.params[2].default, 0);
});

test('les modificateurs des états actifs s’appliquent à l’évaluation sans toucher aux valeurs stockées', () => {
  const values = initial();
  assert.equal(evaluateSheet(schema, values).resolve('dex'), 8);
  // Ralenti : DEX -2, propagé au calculé défense = dex + bonus_def.
  const ralenti = evaluateSheet(schema, values, ['ralenti']);
  assert.equal(ralenti.resolve('dex'), 8 - 2);
  assert.equal(ralenti.computed.defense, 8 - 2);
  // Cumul de deux états ciblant le même attribut.
  assert.equal(evaluateSheet(schema, values, ['ralenti', 'enrage']).resolve('dex'), 8 - 4);
  assert.equal(evaluateSheet(schema, values, ['ralenti', 'enrage']).resolve('intu'), 8 - 2);
  // État inconnu ou inactif : aucun effet.
  assert.equal(evaluateSheet(schema, values, ['inconnu']).resolve('dex'), 8);
  // Les valeurs stockées ne changent pas.
  assert.equal(values.dex, 8);
});

test('les modificateurs se propagent aux maximums de ressources via les formules', () => {
  const values = initial();
  // pv.max = niveau + 5 * pui + bonus_pv ; Affaibli retire 2 à pui.
  assert.equal(evaluateSheet(schema, values).resources.pv.max, 45);
  assert.equal(evaluateSheet(schema, values, ['affaibli']).resources.pv.max, 35);
  // Empoisonné touche pui et vol : pv.max et pm.max diminuent tous les deux.
  const empoisonne = evaluateSheet(schema, values, ['empoisonne']);
  assert.equal(empoisonne.resources.pv.max, 35);
  assert.equal(empoisonne.resources.pm.max, 35);
  // Le résumé (liste des personnages) reflète les états actifs.
  assert.equal(getSheetSummary(schema, values, ['affaibli']).maxHp, 35);
  assert.equal(getSheetSummary(schema, values).maxHp, 45);
});

test('les jets résolus tiennent compte des états actifs', () => {
  const values = initial();
  assert.equal(resolveRollExpression('1d{dex} + 1d{intu}', schema, values), '1d8 + 1d8');
  assert.equal(resolveRollExpression('1d{dex} + 1d{intu}', schema, values, ['enrage']), '1d6 + 1d6');
  // Un modificateur négatif résolu est proprement soustrait.
  assert.equal(resolveRollExpression('1d{dex} + {init_mod}', schema, { ...values, init_mod: -3 }, ['ralenti']), '1d6 - 3');
});

test('une action paramétrée résout ses paramètres puis les références de fiche', () => {
  const values = initial();
  const action = schema.actions.find((entry) => entry.id === 'test_attribut');
  // Select à optionsFrom : la valeur est l'id d'un élément, résolu indirectement.
  assert.equal(resolveActionRoll(action, { attr1: 'dex', attr2: 'pui', bonus: 2 }, schema, values), '1d8 + 1d8 + 2');
  assert.equal(resolveActionRoll(action, { attr1: 'vol', attr2: 'intu', bonus: -3 }, schema, values), '1d8 + 1d8 - 3');
  // Défauts appliqués pour les paramètres absents.
  assert.equal(resolveActionRoll(action, {}, schema, values), '1d8 + 1d8 + 0');
  // Les états actifs s'appliquent aussi aux éléments résolus indirectement.
  assert.equal(resolveActionRoll(action, { attr1: 'dex', attr2: 'intu', bonus: 0 }, schema, values, ['ralenti']), '1d6 + 1d8 + 0');
  // Les références hors paramètres restent résolues au niveau de la fiche.
  const initiative = schema.actions.find((entry) => entry.id === 'initiative');
  assert.equal(resolveActionRoll(initiative, {}, schema, { ...values, init_mod: 2 }), '1d8 + 1d8 + 2 + 0');
});

test('validateActionParams valide les valeurs contre les paramètres', () => {
  const action = schema.actions.find((entry) => entry.id === 'test_attribut');
  assert.deepEqual(validateActionParams(action, { attr1: 'intu' }), { attr1: 'intu', attr2: 'dex', bonus: 0 });
  assert.throws(() => validateActionParams(action, { attr1: 'inexistant' }), (error) => error.status === 400);
  assert.throws(() => validateActionParams(action, { bonus: 'deux' }), (error) => error.status === 400);
  assert.throws(() => validateActionParams(action, 'pas-un-objet'), (error) => error.status === 400);
});

test('la validation refuse les états invalides', () => {
  const base = {
    format: 'hugginn.character-sheet', version: 1, id: 'etats', name: 'États',
    sections: [{ id: 'main', title: 'Principal', elements: [
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 6, label: 'd6' }, { value: 8, label: 'd8' }] },
      { id: 'nom', label: 'Nom', type: 'text', default: 'Aventurier' },
      { id: 'secret', label: 'Secret', type: 'number', default: 1, gmOnly: true },
    ] }],
  };
  const withState = (state) => ({ ...base, states: [state] });
  // Cible inconnue.
  assert.throws(() => validateSheetSchema(withState({ id: 's', label: 'S', modifiers: [{ target: 'inconnu', delta: -1 }] })), /cible inconnue/);
  // Cible non numérique.
  assert.throws(() => validateSheetSchema(withState({ id: 's', label: 'S', modifiers: [{ target: 'nom', delta: -1 }] })), /pas numérique/);
  // Un état ne peut pas cibler un champ MJ (sa puce révélerait le champ).
  assert.throws(() => validateSheetSchema(withState({ id: 's', label: 'S', modifiers: [{ target: 'secret', delta: -1 }] })), /champ MJ/);
  // gmOnly n'a pas de sens sur un état : tout éditeur de la fiche peut le modifier.
  assert.throws(() => validateSheetSchema(withState({ id: 's', label: 'S', gmOnly: true, modifiers: [{ target: 'dex', delta: -1 }] })), /non pris en charge sur les états/);
  // Identifiant dupliqué, modificateurs absents, delta invalide.
  assert.throws(() => validateSheetSchema({ ...base, states: [
    { id: 's', label: 'S', modifiers: [{ target: 'dex', delta: -1 }] },
    { id: 's', label: 'S2', modifiers: [{ target: 'dex', delta: -1 }] },
  ] }), /dupliqué/);
  assert.throws(() => validateSheetSchema(withState({ id: 's', label: 'S' })), /modificateurs/);
  assert.throws(() => validateSheetSchema(withState({ id: 's', label: 'S', modifiers: [{ target: 'dex', delta: 'deux' }] })), /nombre fini/);
  // Un état valide est accepté, sans clé gmOnly.
  const valid = validateSheetSchema(withState({ id: 's', label: 'S', modifiers: [{ target: 'dex', delta: -2 }] }));
  assert.equal(valid.states[0].modifiers[0].delta, -2);
  assert.equal('gmOnly' in valid.states[0], false);
});

test('la validation refuse les paramètres d’action invalides', () => {
  const base = {
    format: 'hugginn.character-sheet', version: 1, id: 'params', name: 'Params',
    sections: [{ id: 'attributs', title: 'Attributs', elements: [
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 6, label: 'd6' }, { value: 8, label: 'd8' }] },
    ] }],
  };
  const withAction = (action) => ({ ...base, actions: [action] });
  // Référence inconnue (ni paramètre ni élément).
  assert.throws(() => validateSheetSchema(withAction({ id: 'a', label: 'A', expression: '1d{inconnu}' })), /référence inconnue/);
  // Référence à un paramètre avec propriété : les paramètres sont scalaires.
  assert.throws(() => validateSheetSchema(withAction({
    id: 'a', label: 'A', expression: '1d{p.min}',
    params: [{ id: 'p', label: 'P', type: 'number', default: 0 }],
  })), /scalaire/);
  // Paramètres dupliqués, type interdit, optionsFrom inconnue.
  assert.throws(() => validateSheetSchema(withAction({
    id: 'a', label: 'A', expression: '1d{p}',
    params: [
      { id: 'p', label: 'P', type: 'number', default: 0 },
      { id: 'p', label: 'P2', type: 'number', default: 0 },
    ],
  })), /dupliqué/);
  assert.throws(() => validateSheetSchema(withAction({
    id: 'a', label: 'A', expression: '1d{p}',
    params: [{ id: 'p', label: 'P', type: 'longtext' }],
  })), /paramètre invalide/);
  assert.throws(() => validateSheetSchema(withAction({
    id: 'a', label: 'A', expression: '1d{p}',
    params: [{ id: 'p', label: 'P', type: 'select', optionsFrom: 'inexistant' }],
  })), /section inconnue/);
  // Un paramètre masque un élément de même identifiant.
  const shadow = validateSheetSchema(withAction({
    id: 'a', label: 'A', expression: '1d{dex} + {dex}',
    params: [{ id: 'dex', label: 'Dé', type: 'number', default: 6 }],
  }));
  const values = createInitialValues(shadow);
  assert.equal(resolveActionRoll(shadow.actions[0], { dex: 12 }, shadow, values), '1d12 + 12');
});

test('normalizeActiveStates valide, dédoublonne et filtre selon le mode', () => {
  assert.deepEqual(normalizeActiveStates(schema, ['ralenti', 'enrage', 'ralenti']), ['ralenti', 'enrage']);
  assert.deepEqual(normalizeActiveStates(schema, undefined), []);
  assert.deepEqual(normalizeActiveStates(schema, null), []);
  assert.throws(() => normalizeActiveStates(schema, ['inconnu']), /état inconnu/);
  assert.throws(() => normalizeActiveStates(schema, 'ralenti'), /tableau/);
  assert.throws(() => normalizeActiveStates(schema, ['pas un id!']), /identifiant invalide/);
  // Mode non strict (migration) : les ids inconnus sont ignorés.
  assert.deepEqual(normalizeActiveStates(schema, ['ralenti', 'inconnu'], { strict: false }), ['ralenti']);
});

test('la projection conserve tous les états, sans réserve MJ', () => {
  const player = projectSheetData(schema, initial(), false);
  assert.deepEqual(player.schema.states.map((state) => state.id), schema.states.map((state) => state.id));
  const admin = projectSheetData(schema, initial(), true);
  assert.deepEqual(admin.schema.states.map((state) => state.id), schema.states.map((state) => state.id));
  // Les anciens snapshots sans clé states restent projetables.
  const legacy = projectSheetData({ ...schema, states: undefined }, initial(), false);
  assert.deepEqual(legacy.schema.states, []);
});
