import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

async function loadTypeScriptModule(relativePath) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(relativePath, import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const source = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

const { groupMembers, expandIdsToGroups, groupPatches, selectionHasGroup, ungroupPatches } = await loadTypeScriptModule('./elementGroups.ts');
const element = (id, patch = {}) => ({ id, type: 'note', x: 0, y: 0, width: 100, height: 80, rotation: 0, z: 1, data: {}, ...patch });

test('un élément sans groupe forme sa propre unité de sélection', () => {
  const elements = [element('a'), element('b')];
  assert.deepEqual(groupMembers(elements, 'a'), ['a']);
  assert.deepEqual(groupMembers(elements, 'inconnu'), []);
});

test('un élément groupé entraîne tout son groupe', () => {
  const elements = [element('a', { groupId: 'g1' }), element('b', { groupId: 'g1' }), element('c')];
  assert.deepEqual(groupMembers(elements, 'a'), ['a', 'b']);
  assert.deepEqual(expandIdsToGroups(elements, ['b', 'c']), ['a', 'b', 'c']);
});

test('grouper assigne le nouvel identifiant à toute la sélection étendue', () => {
  const elements = [element('a', { groupId: 'ancien' }), element('b', { groupId: 'ancien' }), element('c')];
  const patches = groupPatches(elements, ['a', 'c'], 'nouveau');
  assert.deepEqual(patches, [
    { id: 'a', patch: { groupId: 'nouveau' } },
    { id: 'b', patch: { groupId: 'nouveau' } },
    { id: 'c', patch: { groupId: 'nouveau' } },
  ]);
});

test('selectionHasGroup détecte si la sélection touche un groupe (bascule Ctrl+G)', () => {
  const elements = [element('a', { groupId: 'g1' }), element('b', { groupId: 'g1' }), element('c')];
  assert.equal(selectionHasGroup(elements, ['a']), true);
  assert.equal(selectionHasGroup(elements, ['c', 'b']), true);
  assert.equal(selectionHasGroup(elements, ['c']), false);
  assert.equal(selectionHasGroup(elements, []), false);
  assert.equal(selectionHasGroup(elements, ['inconnu']), false);
});

test('dégrouper dissout tous les groupes touchés, y compris les membres non sélectionnés', () => {
  const elements = [
    element('a', { groupId: 'g1' }),
    element('b', { groupId: 'g1' }),
    element('c', { groupId: 'g2' }),
    element('d'),
  ];
  const patches = ungroupPatches(elements, ['a', 'c']);
  assert.deepEqual(patches, [
    { id: 'a', patch: { groupId: null } },
    { id: 'b', patch: { groupId: null } },
    { id: 'c', patch: { groupId: null } },
  ]);
  assert.deepEqual(ungroupPatches(elements, ['d']), []);
});
