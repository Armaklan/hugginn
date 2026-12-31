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

const { cloneElement, buildClipboard, planPaste } = await loadTypeScriptModule('./elementClipboard.ts');

const element = (id, patch = {}) => ({
  id, type: 'note', x: 0, y: 0, width: 100, height: 80, rotation: 0, z: 1, data: {}, ...patch,
});
const note = (id, patch = {}) => ({
  id, title: 'Note', content: '', author: 'MJ', createdAt: '2024-01-01', updatedAt: '2024-01-01', ...patch,
});
/** Générateur d'ids déterministe pour les tests. */
const idFactory = (prefix = 'new') => {
  let counter = 0;
  return () => `${prefix}-${(counter += 1)}`;
};

test('cloneElement : copie profonde des points et des tags', () => {
  const source = element('a', { type: 'draw', data: { points: [[1, 2], [3, 4]], tags: ['x'] } });
  const copy = cloneElement(source);
  assert.notEqual(copy, source);
  assert.notEqual(copy.data, source.data);
  assert.notEqual(copy.data.points, source.data.points);
  assert.notEqual(copy.data.tags, source.data.tags);
  copy.data.points[0][0] = 99;
  copy.data.tags.push('y');
  assert.equal(source.data.points[0][0], 1);
  assert.deepEqual(source.data.tags, ['x']);
});

test('buildClipboard : sélection vide -> presse-papiers vide', () => {
  const clipboard = buildClipboard([element('a')], [], []);
  assert.deepEqual(clipboard.elements, []);
  assert.deepEqual(clipboard.notes, []);
});

test('buildClipboard : étend la sélection aux groupes complets', () => {
  const elements = [
    element('a', { groupId: 'g1' }),
    element('b', { groupId: 'g1' }),
    element('c'),
  ];
  const clipboard = buildClipboard(elements, [], ['a']);
  assert.deepEqual(clipboard.elements.map((entry) => entry.id).sort(), ['a', 'b']);
});

test('buildClipboard : emporte les liens dont les deux extrémités sont copiées', () => {
  const elements = [
    element('a'),
    element('b'),
    element('c'),
    element('l1', { type: 'link', data: { from: 'a', to: 'b' } }),
    element('l2', { type: 'link', data: { from: 'a', to: 'c' } }),
  ];
  const clipboard = buildClipboard(elements, [], ['a', 'b']);
  assert.deepEqual(clipboard.elements.map((entry) => entry.id).sort(), ['a', 'b', 'l1']);
  // Le lien l2 (extrémité c hors sélection) est ignoré.
  assert.ok(!clipboard.elements.some((entry) => entry.id === 'l2'));
});

test('buildClipboard : collecte les notes des cartes (kind card uniquement)', () => {
  const elements = [
    element('card1', { type: 'card', data: { noteId: 'n1', label: 'Carte' } }),
    element('card2', { type: 'card', data: { noteId: 'n2', label: 'Carte 2' } }),
  ];
  const notes = [
    note('n1', { kind: 'card', title: 'Titre carte', content: 'Contenu riche' }),
    note('n2', { title: 'Note journal' }), // pas kind 'card' : ignorée
  ];
  const clipboard = buildClipboard(elements, notes, ['card1', 'card2']);
  assert.equal(clipboard.notes.length, 1);
  assert.deepEqual(clipboard.notes[0], { noteId: 'n1', title: 'Titre carte', content: 'Contenu riche' });
});

test('planPaste : nouveaux ids, décalage et z au-dessus de l’existant', () => {
  const clipboard = buildClipboard([element('a', { x: 10, y: 20, z: 3 })], [], ['a']);
  const plan = planPaste(clipboard, [element('exists', { z: 7 })], 32, idFactory());
  assert.equal(plan.elements.length, 1);
  const pasted = plan.elements[0];
  assert.notEqual(pasted.id, 'a');
  assert.equal(pasted.x, 42);
  assert.equal(pasted.y, 52);
  assert.equal(pasted.z, 8);
});

test('planPaste : décale aussi les points des tracés (coordonnées monde)', () => {
  const source = element('draw1', { type: 'draw', x: 5, y: 6, data: { points: [[5, 6], [50, 60]] } });
  const clipboard = buildClipboard([source], [], ['draw1']);
  const plan = planPaste(clipboard, [], 32, idFactory());
  assert.deepEqual(plan.elements[0].data.points, [[37, 38], [82, 92]]);
  assert.equal(plan.elements[0].x, 37);
  assert.equal(plan.elements[0].y, 38);
  // La source n'est pas mutée.
  assert.deepEqual(source.data.points, [[5, 6], [50, 60]]);
});

test('planPaste : les groupes copiés restent groupés sous un nouvel id', () => {
  const elements = [element('a', { groupId: 'g1' }), element('b', { groupId: 'g1' }), element('c')];
  const clipboard = buildClipboard(elements, [], ['a', 'b', 'c']);
  const plan = planPaste(clipboard, [], 32, idFactory());
  const [pa, pb, pc] = plan.elements;
  assert.ok(pa.groupId && pb.groupId);
  assert.equal(pa.groupId, pb.groupId);
  assert.notEqual(pa.groupId, 'g1');
  assert.equal(pc.groupId, undefined);
});

test('planPaste : remappe les extrémités des liens vers les nouveaux ids', () => {
  const elements = [
    element('a'),
    element('b'),
    element('l1', { type: 'link', data: { from: 'a', to: 'b' } }),
  ];
  const clipboard = buildClipboard(elements, [], ['a', 'b']);
  const plan = planPaste(clipboard, [], 32, idFactory());
  const link = plan.elements.find((entry) => entry.type === 'link');
  assert.ok(link);
  assert.equal(plan.elements.length, 3);
  assert.ok(plan.elements.some((entry) => entry.id === link.data.from));
  assert.ok(plan.elements.some((entry) => entry.id === link.data.to));
  assert.notEqual(link.data.from, 'a');
  assert.notEqual(link.data.to, 'b');
  assert.notEqual(link.data.from, link.data.to);
});

test('planPaste : ignore un lien dont une extrémité manque', () => {
  const clipboard = {
    elements: [element('l1', { type: 'link', data: { from: 'a', to: 'b' } })],
    notes: [],
  };
  const plan = planPaste(clipboard, [], 32, idFactory());
  assert.deepEqual(plan.elements, []);
});

test('planPaste : une carte collée reçoit une note neuve avec le contenu source', () => {
  const elements = [element('card1', { type: 'card', data: { noteId: 'n1', label: 'Carte' } })];
  const notes = [note('n1', { kind: 'card', title: 'Titre carte', content: 'Contenu riche' })];
  const clipboard = buildClipboard(elements, notes, ['card1']);
  const plan = planPaste(clipboard, [], 32, idFactory());
  const pasted = plan.elements[0];
  assert.notEqual(pasted.data.noteId, 'n1');
  assert.equal(plan.cardNotes.length, 1);
  assert.equal(plan.cardNotes[0].noteId, pasted.data.noteId);
  assert.equal(plan.cardNotes[0].elementId, pasted.id);
  assert.equal(plan.cardNotes[0].title, 'Titre carte');
  assert.equal(plan.cardNotes[0].content, 'Contenu riche');
});

test('planPaste : carte sans note source -> titre de repli sur le libellé', () => {
  const clipboard = buildClipboard([element('card1', { type: 'card', data: { noteId: 'n1', label: 'Ma carte' } })], [], ['card1']);
  const plan = planPaste(clipboard, [], 32, idFactory());
  assert.equal(plan.cardNotes[0].title, 'Ma carte');
  assert.equal(plan.cardNotes[0].content, '');
});

test('planPaste : copie fidèle des autres champs (verrou, rotation, data)', () => {
  const source = element('a', { locked: true, rotation: 45, data: { color: '#fff', custom: { nested: true } } });
  const clipboard = buildClipboard([source], [], ['a']);
  const plan = planPaste(clipboard, [], 32, idFactory());
  assert.equal(plan.elements[0].locked, true);
  assert.equal(plan.elements[0].rotation, 45);
  assert.equal(plan.elements[0].data.color, '#fff');
  assert.deepEqual(plan.elements[0].data.custom, { nested: true });
});
