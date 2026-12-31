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

const {
  applyElementPatches, recordPendingPatches, confirmPendingPatches, dropPendingSeq, applyPendingPatches,
} = await loadTypeScriptModule('./roomPatches.ts');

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

test('recordPendingPatches : le dernier patch absolu remplace le précédent', () => {
  const pending = new Map();
  recordPendingPatches(pending, [{ id: 'note-1', patch: { x: 150, y: 160 } }], 0);
  recordPendingPatches(pending, [{ id: 'note-1', patch: { x: 200, y: 210 } }], 0);
  assert.deepEqual(pending.get('note-1'), { patch: { x: 200, y: 210 }, seq: 0 });
});

test('confirmPendingPatches : seuls les patchs envoyés et accusés réception sont retirés', () => {
  const pending = new Map();
  recordPendingPatches(pending, [{ id: 'geste', patch: { x: 1 } }], 0); // geste en cours, jamais auto-confirmé
  recordPendingPatches(pending, [{ id: 'envoye-3', patch: { x: 3 } }], 3);
  recordPendingPatches(pending, [{ id: 'envoye-5', patch: { x: 5 } }], 5);

  confirmPendingPatches(pending, 0);
  assert.equal(pending.size, 3, 'ack absent : rien n’est confirmé');
  confirmPendingPatches(pending, 4);
  assert.deepEqual([...pending.keys()].sort(), ['envoye-5', 'geste'], 'seq 3 confirmé, seq 5 et geste en cours conservés');
  confirmPendingPatches(pending, 5);
  assert.deepEqual([...pending.keys()], ['geste'], 'seq 5 confirmé à son tour ; le geste en cours survit');
});

test('dropPendingSeq retire les patchs d’une mutation rejetée', () => {
  const pending = new Map();
  recordPendingPatches(pending, [{ id: 'a', patch: { x: 1 } }], 7);
  recordPendingPatches(pending, [{ id: 'b', patch: { x: 2 } }], 8);
  dropPendingSeq(pending, 7);
  assert.deepEqual([...pending.keys()], ['b']);
  dropPendingSeq(pending, 999);
  assert.equal(pending.size, 1, 'séquence inconnue : sans effet');
});

test('applyPendingPatches superpose les patchs en attente à un état entrant', () => {
  const pending = new Map();
  recordPendingPatches(pending, [{ id: 'note-1', patch: { x: 777, y: 888 } }], 4);
  // État entrant du serveur : position d'origine (mutation pas encore traitée)
  // et une note ajoutée par un autre joueur.
  const incoming = makeRoom([note(), note({ id: 'note-2', x: 0, y: 0 })], { revision: 2 });
  const merged = applyPendingPatches(incoming, pending);
  assert.equal(merged.elements.find((element) => element.id === 'note-1').x, 777, 'la position optimiste l’emporte sur l’écho ancien');
  assert.equal(merged.elements.find((element) => element.id === 'note-1').y, 888);
  assert.ok(merged.elements.some((element) => element.id === 'note-2'), 'les changements des autres joueurs sont conservés');
  assert.equal(merged.revision, 2);
  assert.equal(applyPendingPatches(incoming, new Map()), incoming, 'sans patch en attente : état inchangé');
});

test('scénario « mouvements enchaînés » : l’écho ancien ne fait jamais reculer l’élément', () => {
  const pending = new Map();
  const room = makeRoom([note()]);
  // Relâchement 1 : position P1 envoyée avec seq 1.
  recordPendingPatches(pending, [{ id: 'note-1', patch: { x: 200, y: 200 } }], 1);
  // Relâchement 2 (avant l'écho de 1) : position P2 envoyée avec seq 2.
  recordPendingPatches(pending, [{ id: 'note-1', patch: { x: 400, y: 400 } }], 2);
  // L'écho du relâchement 1 arrive (ack 1, état à P1) : P2 doit rester affichée.
  const echo1 = makeRoom([note({ x: 200, y: 200 })], { revision: 2 });
  confirmPendingPatches(pending, 1);
  const merged1 = applyPendingPatches(echo1, pending);
  assert.equal(merged1.elements[0].x, 400, 'l’écho ancien (P1) n’écrase pas la position optimiste P2');
  // L'écho du relâchement 2 arrive (ack 2, état à P2) : plus rien en attente.
  const echo2 = makeRoom([note({ x: 400, y: 400 })], { revision: 3 });
  confirmPendingPatches(pending, 2);
  assert.equal(pending.size, 0);
  assert.equal(applyPendingPatches(echo2, pending).elements[0].x, 400);
});

test('applyPendingPatches ignore un élément supprimé entre-temps', () => {
  const pending = new Map();
  recordPendingPatches(pending, [{ id: 'note-1', patch: { x: 777, y: 888 } }], 0);
  const incoming = makeRoom([], { revision: 2 });
  assert.equal(applyPendingPatches(incoming, pending).elements.length, 0, 'pas de résurrection d’un élément supprimé');
});
