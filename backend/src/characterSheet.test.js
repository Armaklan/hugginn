import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rollDice } from './dice.js';
import {
  createInitialValues, evaluateSheet, getResourceColors, getSheetSummary, migrateSheetValues, projectSheetData,
  RESOURCE_COLORS, resolveRollExpression, resolveTableRowRoll, validateSheetSchema, validateSheetValues,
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
    resources: [
      { id: 'pv', label: 'Points de Vie (PV)', color: '#d47b6d', current: 45, min: 0, max: 45 },
      { id: 'pm', label: 'Points de Magie (PM)', color: '#5b8dd9', current: 45, min: 0, max: 45 },
      { id: 'pi', label: "Points d'Inventaire (PI)", color: '#d7b46a', current: 6, min: 0, max: 6 },
      // Points Fabula sans maximum ni couleur dans l'exemple : score, max null,
      // et l'auto évite les couleurs explicites (rouge, bleu, jaune déjà pris).
      { id: 'fabula', label: 'Points Fabula', color: '#7f9fb2', current: 0, min: 0, max: null },
    ],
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

test('les colonnes de détail pliable sont validées et leurs valeurs conservées', () => {
  const competences = schema.sections.find((section) => section.id === 'competences').elements[0];
  assert.equal(competences.columns[0].detail, undefined);
  assert.equal(competences.columns[1].type, 'number');
  assert.equal(competences.columns[1].detail, true);
  assert.equal(competences.columns[1].default, 1);
  assert.equal(competences.columns[2].detail, true);
  const values = validateSheetValues(schema, {
    competences: [{ competence_nom: 'Magie arcanique', competence_niveau: 3, competence_detail: '**Description** de la compétence' }],
  }, { base: initial() });
  assert.deepEqual(values.competences, [
    { competence_nom: 'Magie arcanique', competence_niveau: 3, competence_detail: '**Description** de la compétence' },
  ]);
  assert.throws(() => validateSheetValues(schema, {
    competences: [{ competence_nom: 'Magie arcanique', competence_niveau: '3', competence_detail: '' }],
  }, { base: initial() }), /nombre fini/);
  assert.throws(() => validateSheetValues(schema, {
    competences: [{ competence_nom: 'Magie arcanique', competence_niveau: 11, competence_detail: '' }],
  }, { base: initial() }), /maximum 10/);

  const revalidated = validateSheetSchema(JSON.parse(JSON.stringify(schema)));
  const revalidatedCompetences = revalidated.sections.find((section) => section.id === 'competences').elements[0];
  assert.equal(revalidatedCompetences.columns[1].detail, true, 'la re-validation conserve le niveau dépliable');
  assert.equal(revalidatedCompetences.columns[2].detail, true, 'la re-validation conserve le détail');

  const invalidProperty = structuredClone(example);
  invalidProperty.sections[0].elements[0].detail = true;
  assert.throws(() => validateSheetSchema(invalidProperty), /detail.*réservé aux colonnes/);
  const invalidType = structuredClone(example);
  invalidType.sections.find((section) => section.id === 'competences').elements[0].columns[2].detail = 'oui';
  assert.throws(() => validateSheetSchema(invalidType), /detail.*booléen/);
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

test('optionsFrom dérive les options des éléments de la section ciblée', () => {
  const armes = schema.sections.find((section) => section.id === 'armes').elements[0];
  const attr1 = armes.columns.find((column) => column.id === 'arme_attribut1');
  assert.equal(attr1.optionsFrom, 'attributs');
  assert.deepEqual(attr1.options.map((option) => option.value), ['dex', 'intu', 'pui', 'vol']);
  assert.deepEqual(attr1.options.map((option) => option.label), ['DEX (Dextérité)', 'INT (Intuition)', 'PUI (Puissance)', 'VOL (Volonté)']);
  assert.equal(attr1.default, 'dex');
  // La validation des valeurs vérifie l'appartenance aux options résolues.
  const values = initial();
  assert.throws(() => validateSheetValues(schema, { armes: [{ arme_attribut1: 'inconnu' }] }, { base: values }), /options/);
  const updated = validateSheetValues(schema, { armes: [{ arme_attribut1: 'pui', arme_attribut2: 'vol' }] }, { base: values });
  assert.equal(updated.armes[0].arme_attribut1, 'pui');
});

test('optionsFrom au niveau fiche résout l\'indirection dans les formules et les jets', () => {
  const typed = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'options-from', name: 'OptionsFrom',
    sections: [
      { id: 'attrs', title: 'Attributs', elements: [
        { id: 'dex', label: 'DEX', type: 'number', default: 8 },
        { id: 'intu', label: 'INT', type: 'number', default: 10 },
      ] },
      { id: 'main', title: 'Principal', elements: [
        { id: 'favori', label: 'Attribut favori', type: 'select', optionsFrom: 'attrs' },
        { id: 'bonus', label: 'Bonus', type: 'computed', formula: 'favori + 2' },
      ] },
    ],
    actions: [{ id: 'test', label: 'Test', expression: '1d20 + {favori}' }],
  });
  const values = createInitialValues(typed);
  assert.equal(values.favori, 'dex');
  assert.equal(evaluateSheet(typed, values).computed.bonus, 10);
  const updated = validateSheetValues(typed, { favori: 'intu' }, { base: values });
  assert.equal(evaluateSheet(typed, updated).computed.bonus, 12);
  assert.equal(resolveRollExpression('1d20 + {favori}', typed, updated), '1d20 + 10');
});

test('optionsFrom refuse les sections inconnues, MJ ou mutuellement exclusives', () => {
  const base = {
    format: 'hugginn.character-sheet', version: 1, id: 'bad', name: 'Bad',
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 's', label: 'S', type: 'select', optionsFrom: 'inexistante' },
    ] }],
  };
  assert.throws(() => validateSheetSchema(base), /section inconnue/);
  const gmTarget = {
    format: 'hugginn.character-sheet', version: 1, id: 'bad2', name: 'Bad2',
    sections: [
      { id: 'secret', title: 'S', gmOnly: true, elements: [{ id: 'x', label: 'X', type: 'number' }] },
      { id: 'main', title: 'M', elements: [{ id: 's', label: 'S', type: 'select', optionsFrom: 'secret' }] },
    ],
  };
  assert.throws(() => validateSheetSchema(gmTarget), /MJ/);
});

test('le jet de ligne de table résout les colonnes optionsFrom en dés', () => {
  const armes = schema.sections.find((section) => section.id === 'armes').elements[0];
  assert.deepEqual(armes.roll, { label: 'Attaque', expression: '1d{arme_attribut1} + 1d{arme_attribut2}' });
  const values = validateSheetValues(schema, {
    dex: 12, intu: 10,
    armes: [{ arme_nom: 'Épée', arme_attribut1: 'dex', arme_attribut2: 'intu' }],
  }, { base: initial() });
  const row = values.armes[0];
  assert.equal(resolveTableRowRoll(armes.roll.expression, armes, row, schema, values), '1d12 + 1d10');
  // Changement d'attributs dans la ligne : le jet suit.
  const otherRow = { ...row, arme_attribut1: 'pui', arme_attribut2: 'vol' };
  const custom = { ...values, pui: 6, vol: 8 };
  assert.equal(resolveTableRowRoll(armes.roll.expression, armes, otherRow, schema, custom), '1d6 + 1d8');
  // Référence à un élément de fiche hors colonne : résolution standard.
  assert.equal(resolveTableRowRoll('1d{arme_attribut1} + {init_mod}', armes, row, schema, { ...values, init_mod: -2 }), '1d12 - 2');
  // Colonne texte non numérique dans le jet : erreur claire.
  assert.throws(() => resolveTableRowRoll('1d{arme_nom}', armes, row, schema, values), /non numérique/);
});

test('le roll objet est refusé hors table et la validation est idempotente', () => {
  assert.throws(() => validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'bad-roll', name: 'Bad',
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'n', label: 'N', type: 'number', roll: { label: 'X', expression: '1d6' } },
    ] }],
  }), /réservé aux tables/);
  // Re-valider un schéma déjà normalisé (optionsFrom + options résolues) ne doit pas échouer.
  const revalidated = validateSheetSchema(JSON.parse(JSON.stringify(schema)));
  const armes = revalidated.sections.find((section) => section.id === 'armes').elements[0];
  assert.deepEqual(armes.roll, { label: 'Attaque', expression: '1d{arme_attribut1} + 1d{arme_attribut2}' });
  assert.deepEqual(armes.columns.find((column) => column.id === 'arme_attribut1').options.map((option) => option.value), ['dex', 'intu', 'pui', 'vol']);
});

test('migrateSheetValues conserve les valeurs compatibles et complète les nouveautés', () => {
  const v1 = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'mig', name: 'Migration',
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'name', label: 'Nom', type: 'text', required: true, default: 'A' },
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 6, label: 'd6' }, { value: 8, label: 'd8' }, { value: 12, label: 'd12' }] },
      { id: 'pv', label: 'PV', type: 'resource', max: 30, starts: 'full' },
      { id: 'ancien', label: 'Ancien', type: 'text', default: 'x' },
      { id: 'armes', label: 'Armes', type: 'table', columns: [
        { id: 'nom', label: 'Nom', type: 'text' },
        { id: 'attr', label: 'Attr', type: 'select', options: [{ value: 'dex', label: 'DEX' }, { value: 'intu', label: 'INT' }] },
      ] },
    ] }],
  });
  const v2 = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'mig', name: 'Migration v2',
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'name', label: 'Nom', type: 'text', required: true, default: 'A' },
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 8, label: 'd8' }, { value: 10, label: 'd10' }] },
      { id: 'pv', label: 'PV', type: 'resource', max: 20, starts: 'full' },
      { id: 'nouveau', label: 'Nouveau', type: 'number', default: 5 },
      { id: 'armes', label: 'Armes', type: 'table', columns: [
        { id: 'nom', label: 'Nom', type: 'text' },
        { id: 'attr', label: 'Attr', type: 'select', options: [{ value: 'dex', label: 'DEX' }] },
        { id: 'degats', label: 'Dégâts', type: 'text', default: '1d6' },
      ] },
    ] }],
  });
  const values = validateSheetValues(v1, {
    name: 'Lyra', dex: 12, pv: { current: 25 }, ancien: 'perdu',
    armes: [{ nom: 'Épée', attr: 'intu' }, { nom: 'Bâton', attr: 'dex' }],
  }, { base: createInitialValues(v1), enforceRequired: false });

  const migrated = migrateSheetValues(values, v2);
  assert.equal(migrated.name, 'Lyra', 'valeur compatible conservée');
  assert.equal(migrated.dex, 8, 'option retirée : retour au défaut');
  assert.equal(migrated.pv.current, 20, 'ressource bornée au nouveau maximum');
  assert.equal(migrated.ancien, undefined, 'élément retiré ignoré');
  assert.equal(migrated.nouveau, 5, 'nouvel élément initialisé au défaut');
  assert.equal(migrated.armes.length, 2, 'lignes de table conservées');
  assert.deepEqual(migrated.armes[0], { nom: 'Épée', attr: 'dex', degats: '1d6' }, 'cellule invalide : défaut de colonne, nouvelle colonne : défaut');
  assert.deepEqual(migrated.armes[1], { nom: 'Bâton', attr: 'dex', degats: '1d6' }, 'cellule valide conservée');

  // Migration idempotente : migrer des valeurs déjà migrées ne change rien.
  assert.deepEqual(migrateSheetValues(migrated, v2), migrated);
  // Valeurs nulles ou absentes : simple initialisation du nouveau schéma.
  assert.deepEqual(migrateSheetValues(null, v2), createInitialValues(v2));
});

test('summary.resources liste des ressources valides et refuse les références invalides', () => {
  const build = (resources, extraElements = []) => ({
    format: 'hugginn.character-sheet', version: 1, id: 'sum', name: 'Summary',
    summary: { resources },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'PV', type: 'resource', max: 30, starts: 'full' },
      { id: 'pm', label: 'PM', type: 'resource', max: 10, starts: 'full' },
      { id: 'niveau', label: 'Niveau', type: 'number', default: 1 },
      ...extraElements,
    ] }],
  });
  const valid = validateSheetSchema(build(['pv', 'pm']));
  assert.deepEqual(valid.summary.resources, ['pv', 'pm']);
  assert.throws(() => validateSheetSchema(build(['inconnu'])), /élément inconnu/);
  assert.throws(() => validateSheetSchema(build(['niveau'])), /pas une ressource/);
  assert.throws(() => validateSheetSchema(build(['pv', 'pv'])), /dupliquée/);
  assert.throws(() => validateSheetSchema(build([])), /1 à 20/);
  assert.throws(() => validateSheetSchema(build(Array.from({ length: 21 }, (_, i) => `r${i}`))), /1 à 20/);
  assert.throws(() => validateSheetSchema(build(['secret'], [{ id: 'secret', label: 'S', type: 'resource', max: 5, gmOnly: true }])), /MJ/);
});

test('getSheetSummary expose les ressources et utilise la première comme jauge sans hitPoints', () => {
  const typed = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'sum2', name: 'Summary 2',
    summary: { resources: ['pv', 'pm'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'PV', type: 'resource', max: 30, starts: 'full' },
      { id: 'pm', label: 'PM', type: 'resource', max: 10, starts: 'empty' },
    ] }],
  });
  const values = createInitialValues(typed);
  const summary = getSheetSummary(typed, values);
  assert.equal(summary.hp, 30, 'sans hitPoints, la première ressource sert de jauge');
  assert.equal(summary.maxHp, 30);
  assert.deepEqual(summary.resources, [
    { id: 'pv', label: 'PV', color: '#d7b46a', current: 30, min: 0, max: 30 },
    { id: 'pm', label: 'PM', color: '#7f9fb2', current: 0, min: 0, max: 10 },
  ]);
  // hitPoints explicite reste prioritaire pour la jauge.
  const withHitPoints = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'sum3', name: 'Summary 3',
    summary: { hitPoints: 'pm', resources: ['pv', 'pm'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'PV', type: 'resource', max: 30, starts: 'full' },
      { id: 'pm', label: 'PM', type: 'resource', max: 10, starts: 'full' },
    ] }],
  });
  const summary2 = getSheetSummary(withHitPoints, createInitialValues(withHitPoints));
  assert.equal(summary2.hp, 10);
  assert.equal(summary2.maxHp, 10);
});

test('ressource sans maximum : validation, score libre et résolution', () => {
  const build = (resource) => ({
    format: 'hugginn.character-sheet', version: 1, id: 'tokens', name: 'Jetons',
    summary: { resources: ['jetons'] },
    sections: [{ id: 'main', title: 'M', elements: [resource] }],
    actions: [{ id: 'depenser', label: 'Dépenser', expression: '1d6 + {jetons}' }],
  });
  // max omis ou null : ressource sans maximum, départ vide par défaut.
  for (const resource of [
    { id: 'jetons', label: 'Jetons', type: 'resource' },
    { id: 'jetons', label: 'Jetons', type: 'resource', max: null },
  ]) {
    const schema = validateSheetSchema(build(resource));
    const element = schema.sections[0].elements[0];
    assert.equal(element.max, undefined);
    assert.equal(element.starts, 'empty');
    assert.equal(element.min, 0);
    const values = createInitialValues(schema);
    assert.deepEqual(values.jetons, { current: 0 });
    // Le score n'est plafonné que par le minimum.
    const high = validateSheetValues(schema, { jetons: { current: 999 } }, { base: values });
    assert.equal(high.jetons.current, 999);
    const low = validateSheetValues(schema, { jetons: { current: -5 } }, { base: values });
    assert.equal(low.jetons.current, 0, 'minimum toujours appliqué');
    // Évaluation : max null, courant résolu, .max refusé avec un message clair.
    const evaluation = evaluateSheet(schema, high);
    assert.deepEqual(evaluation.resources.jetons, { current: 999, min: 0, max: null });
    assert.equal(evaluation.resolve('jetons'), 999);
    assert.equal(evaluation.resolve('jetons.current'), 999);
    assert.throws(() => evaluation.resolve('jetons.max'), /pas de maximum/);
    assert.throws(() => resolveRollExpression('1d6 + {jetons.max}', schema, high), /pas de maximum/);
    assert.equal(resolveRollExpression('1d6 + {jetons}', schema, high), '1d6 + 999');
    // Résumé : max null passé tel quel, jauge hp à 0 sans maximum.
    const summary = getSheetSummary(schema, high);
    assert.deepEqual(summary.resources, [{ id: 'jetons', label: 'Jetons', color: '#d7b46a', current: 999, min: 0, max: null }]);
    assert.equal(summary.maxHp, 0);
    // Re-validation du schéma normalisé : idempotente.
    assert.doesNotThrow(() => validateSheetSchema(JSON.parse(JSON.stringify(schema))));
  }
  // starts « full » sans maximum : refusé.
  assert.throws(() => validateSheetSchema(build({ id: 'jetons', label: 'J', type: 'resource', starts: 'full' })), /nécessite un maximum/);
  // default sous le minimum : refusé ; au-dessus : accepté sans plafond.
  assert.throws(() => validateSheetSchema(build({ id: 'jetons', label: 'J', type: 'resource', min: 2, default: 1 })), /hors des limites/);
  const withDefault = validateSheetSchema(build({ id: 'jetons', label: 'J', type: 'resource', default: 3 }));
  assert.equal(createInitialValues(withDefault).jetons.current, 3);
  // Un maximum invalide reste refusé.
  assert.throws(() => validateSheetSchema(build({ id: 'jetons', label: 'J', type: 'resource', min: 5, max: 2 })), /inférieur à min/);
});

test('migration entre ressource bornée et sans maximum', () => {
  const build = (max) => validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'mig-res', name: 'Migration ressource',
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'jetons', label: 'Jetons', type: 'resource', ...(max === null ? {} : { max }) },
    ] }],
  });
  const bounded = build(10);
  const unbounded = build(null);
  const values = validateSheetValues(bounded, { jetons: { current: 8 } }, { base: createInitialValues(bounded), enforceRequired: false });
  // Bornée → sans maximum : le score est conservé, plus de plafond.
  const freed = migrateSheetValues(values, unbounded);
  assert.equal(freed.jetons.current, 8);
  assert.equal(validateSheetValues(unbounded, { jetons: { current: 50 } }, { base: freed }).jetons.current, 50);
  // Sans maximum → bornée : le score est borné au nouveau maximum.
  const rebounded = migrateSheetValues({ jetons: { current: 50 } }, bounded);
  assert.equal(rebounded.jetons.current, 10);
});

test('couleurs de ressources : template, validation et affectation automatique distincte', () => {
  const build = (elements) => validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'colors', name: 'Couleurs',
    sections: [{ id: 'main', title: 'M', elements }],
  });
  const schema = build([
    { id: 'a', label: 'A', type: 'resource', max: 10, color: '#ff0000' },
    { id: 'b', label: 'B', type: 'resource', max: 10 },
    { id: 'c', label: 'C', type: 'resource' },
    { id: 'd', label: 'D', type: 'resource', max: 5, color: '#00ff00' },
    { id: 'e', label: 'E', type: 'resource', max: 5 },
  ]);
  const colors = getResourceColors(schema);
  assert.equal(colors.a, '#ff0000', 'couleur du template conservée');
  assert.equal(colors.b, RESOURCE_COLORS[0], 'auto : première couleur de la palette');
  assert.equal(colors.c, RESOURCE_COLORS[1], 'auto : suivante, distincte');
  assert.equal(colors.d, '#00ff00');
  assert.equal(colors.e, RESOURCE_COLORS[2], 'auto : continue dans la palette');
  assert.equal(new Set(Object.values(colors)).size, 5, 'cinq couleurs distinctes');
  // L'auto évite une couleur de la palette déjà choisie explicitement.
  const paletteTaken = build([
    { id: 'a', label: 'A', type: 'resource', max: 10, color: RESOURCE_COLORS[0] },
    { id: 'b', label: 'B', type: 'resource', max: 10 },
  ]);
  assert.equal(getResourceColors(paletteTaken).b, RESOURCE_COLORS[1], 'l’auto saute la couleur explicite');
  // Formats refusés : couleur invalide ou posée sur un non-resource.
  assert.throws(() => build([{ id: 'a', label: 'A', type: 'resource', max: 5, color: 'red' }]), /hexadécimale/);
  assert.throws(() => build([{ id: 'a', label: 'A', type: 'resource', max: 5, color: '#12345' }]), /hexadécimale/);
  assert.throws(() => build([{ id: 'a', label: 'A', type: 'number', color: '#fff' }]), /réservée aux ressources/);
  // Format court #rgb accepté.
  assert.equal(getResourceColors(build([{ id: 'a', label: 'A', type: 'resource', max: 5, color: '#f00' }])).a, '#f00');
  // getSheetSummary propage la couleur (explicite ou auto).
  const withSummary = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'colors2', name: 'C2',
    summary: { resources: ['a', 'b'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'a', label: 'A', type: 'resource', max: 10, color: '#ff0000' },
      { id: 'b', label: 'B', type: 'resource', max: 10 },
    ] }],
  });
  const summary = getSheetSummary(withSummary, createInitialValues(withSummary));
  assert.deepEqual(summary.resources.map((resource) => resource.color), ['#ff0000', RESOURCE_COLORS[0]]);
});
