import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createInitialValues, validateSheetSchema } from '../../shared/characterSheet.js';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-character-resources-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'characterResources.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./characterResources.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { getCharacterResources, shortResourceLabel } = await import(pathToFileURL(outfile).href);

after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

test('shortResourceLabel extrait l’acronyme entre parenthèses ou tronque le libellé', () => {
  assert.equal(shortResourceLabel('Points de Vie (PV)'), 'PV');
  assert.equal(shortResourceLabel('Points de Magie (PM)'), 'PM');
  assert.equal(shortResourceLabel('Points Fabula'), 'Points Fabula');
  assert.equal(shortResourceLabel('Une ressource au libellé vraiment trop long'), 'Une ressource a…');
  assert.equal(shortResourceLabel('PV'), 'PV');
});

test('getCharacterResources liste les ressources du summary pour une fiche dynamique', () => {
  const schema = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'list', name: 'Liste',
    summary: { resources: ['pv', 'pm'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'Points de Vie (PV)', type: 'resource', max: 30, starts: 'full' },
      { id: 'pm', label: 'Points de Magie (PM)', type: 'resource', max: 10, starts: 'empty' },
      { id: 'cache', label: 'Cache', type: 'resource', max: 5, starts: 'full' },
    ] }],
  });
  const values = createInitialValues(schema);
  const resources = getCharacterResources({ sheet: schema, values });
  assert.deepEqual(resources, [
    { id: 'pv', label: 'Points de Vie (PV)', color: '#d7b46a', current: 30, min: 0, max: 30 },
    { id: 'pm', label: 'Points de Magie (PM)', color: '#7f9fb2', current: 0, min: 0, max: 10 },
  ]);
  assert.equal(resources.some((resource) => resource.id === 'cache'), false, 'seules les ressources du summary sont listées');
});

test('getCharacterResources respecte la couleur explicite du template', () => {
  const schema = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'colors', name: 'Couleurs',
    summary: { resources: ['pv', 'pm'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'PV', type: 'resource', max: 30, starts: 'full', color: '#ff0000' },
      { id: 'pm', label: 'PM', type: 'resource', max: 10 },
    ] }],
  });
  const resources = getCharacterResources({ sheet: schema, values: createInitialValues(schema) });
  assert.equal(resources[0].color, '#ff0000', 'couleur du template');
  assert.equal(resources[1].color, '#d7b46a', 'auto pour la ressource sans couleur');
});

test('getCharacterResources conserve max null pour une ressource sans maximum', () => {
  const schema = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'tokens', name: 'Jetons',
    summary: { resources: ['jetons', 'pv'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'jetons', label: 'Jetons', type: 'resource' },
      { id: 'pv', label: 'Points de Vie (PV)', type: 'resource', max: 30, starts: 'full' },
    ] }],
  });
  const values = createInitialValues(schema);
  values.jetons.current = 7;
  assert.deepEqual(getCharacterResources({ sheet: schema, values }), [
    { id: 'jetons', label: 'Jetons', color: '#d7b46a', current: 7, min: 0, max: null },
    { id: 'pv', label: 'Points de Vie (PV)', color: '#7f9fb2', current: 30, min: 0, max: 30 },
  ]);
});

test('getCharacterResources retourne un tableau vide sans casser sur les cas limites', () => {
  assert.deepEqual(getCharacterResources({ sheet: undefined, values: undefined }), [], 'fiche historique');
  const sansSummary = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'plain', name: 'Plain',
    sections: [{ id: 'main', title: 'M', elements: [{ id: 'pv', label: 'PV', type: 'resource', max: 30 }] }],
  });
  assert.deepEqual(getCharacterResources({ sheet: sansSummary, values: createInitialValues(sansSummary) }), [], 'sans summary.resources');
  // Schéma cassé (référence circulaire) : l'évaluation échoue, la liste ne plante pas.
  const casse = {
    format: 'hugginn.character-sheet', version: 1, id: 'broken', name: 'Broken',
    summary: { resources: ['pv'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'PV', type: 'resource', max: 30, min: 0, starts: 'full', required: false, gmOnly: false, wide: false },
      { id: 'a', label: 'A', type: 'computed', formula: 'b + 1', required: false, gmOnly: false, wide: false },
      { id: 'b', label: 'B', type: 'computed', formula: 'a + 1', required: false, gmOnly: false, wide: false },
    ] }],
    actions: [],
  };
  assert.deepEqual(getCharacterResources({ sheet: casse, values: { pv: { current: 10 } } }), [], 'évaluation en erreur');
});
