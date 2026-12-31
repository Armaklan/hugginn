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

const { applyElementPatches, updateTransientPatches, applyTransientPatches } = await loadTypeScriptModule('./roomPatches.ts');

const now = new Date().toISOString();
const makeRoom = (elements, over = {}) => ({
  id: 'campaign', name: 'Campagne', scene: 'Crypte', chapter: '', sceneId: 'main', activeSceneId: 'main', sceneVisibility: 'public',
  scenes: [{ id: 'main', name: 'Crypte', chapter: '', visibility: 'public', createdAt: now, updatedAt: now }],
  revision: 1, createdAt: now, updatedAt: now,
  board: { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' },
  elements, characters: [], messages: [], rolls: [], notes: [], ...over,
});
const note = (over = {}) => ({ id: 'note-1', type: 'note', x: 100, y: 100, width: 230, height: 150, rotation: 0, z: 1, data: { text: 'hello' }, ...over });

test('applyElementPatches fusionne les données et ignore les autres scènes', () => {
  const room = makeRoom([note()]);
  const patched = applyElementPatches(room, 'main', [{ id: 'note-1', patch: { x: 500, data: { color: '#123456' } } }]);
  assert.equal(patched.elements[0].x, 500);
  assert.equal(patched.elements[0].data.text, 'hello', 'les données non patchées sont conservées');
  assert.equal(patched.elements[0].data.color, '#123456');
  assert.equal(applyElementPatches(room, 'autre-scene', [{ id: 'note-1', patch: { x: 500 } }]), room, 'autre scène : inchangé');
  assert.equal(applyElementPatches(room, 'main', [{ id: 'inconnu', patch: { x: 500 } }]), room, 'élément inconnu : inchangé');
});

test('applyElementPatches étend les bornes du board pour la nouvelle position', () => {
  const room = makeRoom([note()]);
  const patched = applyElementPatches(room, 'main', [{ id: 'note-1', patch: { x: 5000, y: -2000 } }]);
  assert.ok(patched.board.bounds.maxX >= 5000 + 230);
  assert.ok(patched.board.bounds.minY <= -2000);
});

test('updateTransientPatches enregistre un geste local puis le purge à la synchro', () => {
  const transient = new Map();
  updateTransientPatches(transient, [{ id: 'note-1', patch: { x: 150, y: 160 } }], false);
  updateTransientPatches(transient, [{ id: 'note-1', patch: { x: 200, y: 210 } }], false);
  assert.deepEqual(transient.get('note-1'), { x: 200, y: 210 }, 'le dernier patch absolu remplace le précédent');
  updateTransientPatches(transient, [{ id: 'note-1', patch: { x: 200, y: 210 } }], true);
  assert.equal(transient.size, 0, 'la synchronisation finale purge le geste');
});

test('applyTransientPatches superpose le geste en cours à un état entrant', () => {
  const transient = new Map();
  updateTransientPatches(transient, [{ id: 'note-1', patch: { x: 777, y: 888 } }], false);
  // État entrant du serveur : l'élément est resté à sa position d'origine
  // (le glisser n'est pas encore synchronisé) et un autre joueur a ajouté une note.
  const incoming = makeRoom([note(), note({ id: 'note-2', x: 0, y: 0 })], { revision: 2 });
  const merged = applyTransientPatches(incoming, transient);
  assert.equal(merged.elements.find((element) => element.id === 'note-1').x, 777, 'l’élément glissé reste sous la souris');
  assert.equal(merged.elements.find((element) => element.id === 'note-1').y, 888);
  assert.ok(merged.elements.some((element) => element.id === 'note-2'), 'les changements des autres joueurs sont conservés');
  assert.equal(merged.revision, 2);
  assert.equal(applyTransientPatches(incoming, new Map()), incoming, 'sans geste en cours : état inchangé');
});

test('applyTransientPatches ignore un élément supprimé entre-temps', () => {
  const transient = new Map();
  updateTransientPatches(transient, [{ id: 'note-1', patch: { x: 777, y: 888 } }], false);
  const incoming = makeRoom([], { revision: 2 });
  const merged = applyTransientPatches(incoming, transient);
  assert.equal(merged.elements.length, 0, 'pas de résurrection d’un élément supprimé');
});
