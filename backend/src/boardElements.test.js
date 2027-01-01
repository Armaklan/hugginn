import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-board-'));
process.env.DATA_DIR = directory;
const store = await import('./store.js');

const ADMIN = { id: 'admin-1', role: 'admin' };
// Appels store directs (hors routes HTTP) : contexte utilisateur explicite,
// le contrôle d'accès des notes étant couvert par noteVisibility.test.js.
const AS_ADMIN = { user: ADMIN, isGm: true };

function setupRoom(roomId) {
  store.ensureRoom(roomId, `Campagne ${roomId}`);
  return store.getRoom(roomId).activeSceneId;
}

function getScene(state, sceneId) {
  return state.scenes.find((scene) => scene.id === (sceneId || state.activeSceneId));
}

function getElement(roomId, elementId, sceneId = null) {
  return getScene(store.getRoom(roomId), sceneId).elements.find((entry) => entry.id === elementId);
}

function getNote(roomId, noteId) {
  return store.getRoom(roomId).notes.find((entry) => entry.id === noteId);
}

// --- Verrouillage de position ------------------------------------------------

test('verrouillage : updateElement refuse toute géométrie modifiée sur un élément verrouillé', () => {
  const roomId = 'board-lock';
  const sceneId = setupRoom(roomId);
  const element = store.addElement(roomId, { type: 'note', x: 10, y: 20, width: 100, height: 80, rotation: 0, data: { text: 'initial' } }, sceneId);
  store.updateElement(roomId, element.id, { locked: true }, sceneId);

  for (const patch of [{ x: 500 }, { y: 500 }, { width: 300 }, { height: 300 }, { rotation: 45 }]) {
    assert.throws(
      () => store.updateElement(roomId, element.id, patch, sceneId),
      (error) => error.status === 403 && error.message === 'Cet élément est verrouillé : déverrouillez-le pour modifier sa position',
    );
  }
  const unchanged = getElement(roomId, element.id, sceneId);
  assert.equal(unchanged.x, 10);
  assert.equal(unchanged.width, 100);

  // Patch data seul : accepté.
  const patched = store.updateElement(roomId, element.id, { data: { text: 'modifié' } }, sceneId);
  assert.equal(patched.data.text, 'modifié');
  assert.equal(patched.x, 10);

  // Patch z seul : accepté.
  assert.equal(store.updateElement(roomId, element.id, { z: 42 }, sceneId).z, 42);

  // Mêmes valeurs géométriques : accepté.
  const same = store.updateElement(roomId, element.id, { x: 10, y: 20, width: 100, height: 80, rotation: 0 }, sceneId);
  assert.equal(same.x, 10);

  // locked: false explicite + géométrie : accepté.
  const unlocked = store.updateElement(roomId, element.id, { locked: false, x: 500 }, sceneId);
  assert.equal(unlocked.x, 500);
  assert.equal(unlocked.locked, false);
});

test('verrouillage : les points d’un draw verrouillé sont protégés', () => {
  const roomId = 'board-lock-draw';
  const sceneId = setupRoom(roomId);
  const points = [[0, 0], [10, 10]];
  const draw = store.addElement(roomId, { type: 'draw', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { points, color: '#ffffff' } }, sceneId);
  store.updateElement(roomId, draw.id, { locked: true }, sceneId);

  // Mêmes points (comparaison JSON) : accepté.
  store.updateElement(roomId, draw.id, { data: { points: [[0, 0], [10, 10]] } }, sceneId);
  // Points différents : refusé.
  assert.throws(() => store.updateElement(roomId, draw.id, { data: { points: [[1, 1], [2, 2]] } }, sceneId), /verrouillé/);
  // Autre champ data : accepté, points conservés.
  const updated = store.updateElement(roomId, draw.id, { data: { color: '#000000' } }, sceneId);
  assert.equal(updated.data.color, '#000000');
  assert.deepEqual(updated.data.points, points);
});

test('verrouillage : patchElements applique la même enforcement, sans mutation partielle', () => {
  const roomId = 'board-lock-batch';
  const sceneId = setupRoom(roomId);
  const locked = store.addElement(roomId, { type: 'note', x: 1, y: 2, width: 30, height: 40, rotation: 0, data: {} }, sceneId);
  const free = store.addElement(roomId, { type: 'note', x: 5, y: 6, width: 30, height: 40, rotation: 0, data: {} }, sceneId);
  store.updateElement(roomId, locked.id, { locked: true }, sceneId);
  const before = store.getRoom(roomId);

  assert.throws(() => store.patchElements(roomId, [
    { id: free.id, patch: { x: 100 } },
    { id: locked.id, patch: { y: 200 } },
  ], sceneId), /verrouillé/);

  const after = store.getRoom(roomId);
  assert.equal(after.revision, before.revision);
  assert.equal(getElement(roomId, free.id, sceneId).x, 5);

  // Un lot valide passe (géométrie sur l'élément libre, z sur le verrouillé).
  const updated = store.patchElements(roomId, [
    { id: free.id, patch: { x: 100 } },
    { id: locked.id, patch: { z: 7 } },
  ], sceneId);
  assert.equal(updated.length, 2);
  assert.equal(getElement(roomId, free.id, sceneId).x, 100);
  assert.equal(getElement(roomId, locked.id, sceneId).z, 7);
});

test('verrouillage : replaceElements préserve la géométrie d’un élément verrouillé', () => {
  const roomId = 'board-lock-replace';
  const sceneId = setupRoom(roomId);
  const element = store.addElement(roomId, { type: 'note', x: 10, y: 20, width: 100, height: 80, rotation: 0, data: { text: 'initial' } }, sceneId);
  store.updateElement(roomId, element.id, { locked: true }, sceneId);

  const result = store.replaceElements(roomId, [
    { id: element.id, type: 'note', x: 999, y: 999, width: 500, height: 500, rotation: 90, locked: true, data: { text: 'remplacé' } },
  ], sceneId);
  const replaced = result.elements.find((entry) => entry.id === element.id);
  assert.equal(replaced.x, 10);
  assert.equal(replaced.y, 20);
  assert.equal(replaced.width, 100);
  assert.equal(replaced.height, 80);
  assert.equal(replaced.rotation, 0);
  assert.equal(replaced.data.text, 'remplacé');

  // locked: false explicite dans l'entrant : la géométrie entrante s'applique.
  const unlocked = store.replaceElements(roomId, [
    { id: element.id, type: 'note', x: 999, y: 999, width: 500, height: 500, rotation: 90, locked: false, data: {} },
  ], sceneId);
  assert.equal(unlocked.elements.find((entry) => entry.id === element.id).x, 999);
});

test('verrouillage : replaceElements préserve les points d’un draw verrouillé', () => {
  const roomId = 'board-lock-replace-draw';
  const sceneId = setupRoom(roomId);
  const points = [[0, 0], [10, 10], [20, 20]];
  const draw = store.addElement(roomId, { type: 'draw', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { points, color: '#ffffff' } }, sceneId);
  store.updateElement(roomId, draw.id, { locked: true }, sceneId);

  const result = store.replaceElements(roomId, [
    { id: draw.id, type: 'draw', x: 50, y: 60, width: 200, height: 200, rotation: 0, locked: true, data: { points: [[99, 99]], color: '#000000' } },
  ], sceneId);
  const replaced = result.elements.find((entry) => entry.id === draw.id);
  assert.equal(replaced.x, 0);
  assert.equal(replaced.y, 0);
  assert.deepEqual(replaced.data.points, points);
  assert.equal(replaced.data.color, '#000000');
});

// --- Groupes ------------------------------------------------------------------

test('groupes : groupId est assigné puis supprimé par un patch null', () => {
  const roomId = 'board-groups';
  const sceneId = setupRoom(roomId);
  const element = store.addElement(roomId, { type: 'note', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: {} }, sceneId);

  const grouped = store.updateElement(roomId, element.id, { groupId: 'g1' }, sceneId);
  assert.equal(grouped.groupId, 'g1');

  const ungrouped = store.updateElement(roomId, element.id, { groupId: null }, sceneId);
  assert.equal(Object.prototype.hasOwnProperty.call(ungrouped, 'groupId'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(getElement(roomId, element.id, sceneId), 'groupId'), false);
});

test('groupes : patchElements assigne groupId à plusieurs éléments en une seule revision', () => {
  const roomId = 'board-groups-batch';
  const sceneId = setupRoom(roomId);
  const a = store.addElement(roomId, { type: 'note', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: {} }, sceneId);
  const b = store.addElement(roomId, { type: 'note', x: 60, y: 0, width: 50, height: 50, rotation: 0, data: {} }, sceneId);
  const before = store.getRoom(roomId).revision;

  const updated = store.patchElements(roomId, [
    { id: a.id, patch: { groupId: 'g1' } },
    { id: b.id, patch: { groupId: 'g1' } },
  ], sceneId);
  assert.equal(updated.length, 2);
  assert.equal(store.getRoom(roomId).revision, before + 1);
  assert.equal(getElement(roomId, a.id, sceneId).groupId, 'g1');
  assert.equal(getElement(roomId, b.id, sceneId).groupId, 'g1');

  // Le retrait de groupe passe aussi par le lot.
  store.patchElements(roomId, [{ id: a.id, patch: { groupId: null } }], sceneId);
  assert.equal(Object.prototype.hasOwnProperty.call(getElement(roomId, a.id, sceneId), 'groupId'), false);
});

// --- patchElements : validation -------------------------------------------------

test('patchElements : lot invalide refusé, entrées invalides ignorées silencieusement', () => {
  const roomId = 'board-patch-validation';
  const sceneId = setupRoom(roomId);
  const element = store.addElement(roomId, { type: 'note', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: {} }, sceneId);

  for (const invalid of ['pas-un-tableau', null, undefined, 42]) {
    assert.throws(
      () => store.patchElements(roomId, invalid, sceneId),
      (error) => error.status === 400 && error.message === 'patches doit être un tableau',
    );
  }
  // updateElement conserve son 404 historique.
  assert.throws(
    () => store.updateElement(roomId, 'inconnu', { x: 1 }, sceneId),
    (error) => error.status === 404 && error.message === 'Élément introuvable',
  );

  const updated = store.patchElements(roomId, [
    null,
    'entrée invalide',
    { id: 42, patch: { x: 1 } },
    { id: element.id },
    { id: element.id, patch: 'pas-un-objet' },
    { id: element.id, patch: null },
    { id: 'inconnu', patch: { x: 1 } },
    { id: element.id, patch: { x: 77 } },
  ], sceneId);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].x, 77);
  assert.equal(getElement(roomId, element.id, sceneId).x, 77);
});

// --- Éléments carte -------------------------------------------------------------

test('cartes : addElement crée la note liée kind card et renseigne noteId/label', () => {
  const roomId = 'board-card-create';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 10, y: 10, width: 200, height: 120, rotation: 0, data: { label: 'Ma carte', color: '#a1b2c3' } }, sceneId, 'Alice');

  assert.ok(card.data.noteId);
  assert.equal(card.data.label, 'Ma carte');
  assert.equal(card.data.color, '#a1b2c3');
  const note = getNote(roomId, card.data.noteId);
  assert.ok(note);
  assert.equal(note.kind, 'card');
  assert.equal(note.title, 'Ma carte');
  assert.equal(note.content, '');
  assert.equal(note.author, 'Alice');
  assert.ok(note.createdAt && note.updatedAt);
});

test('cartes : titre et auteur par défaut', () => {
  const roomId = 'board-card-defaults';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: {} }, sceneId);
  assert.equal(card.data.label, 'Nouvelle carte');
  const note = getNote(roomId, card.data.noteId);
  assert.equal(note.title, 'Nouvelle carte');
  assert.equal(note.author, 'Aventurier');
});

test('cartes : un noteId valide fourni par le client est réutilisé sans doublon', () => {
  const roomId = 'board-card-reuse';
  const sceneId = setupRoom(roomId);
  const first = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { noteId: 'carte-partagee', label: 'Première' } }, sceneId);
  assert.equal(first.data.noteId, 'carte-partagee');

  const second = store.addElement(roomId, { type: 'card', x: 200, y: 0, width: 100, height: 100, rotation: 0, data: { noteId: 'carte-partagee', label: 'Seconde' } }, sceneId);
  assert.equal(second.data.noteId, 'carte-partagee');
  // La note existante est réutilisée : son titre reste celui de la première création.
  assert.equal(second.data.label, 'Première');
  const state = store.getRoom(roomId);
  assert.equal(state.notes.filter((entry) => entry.id === 'carte-partagee').length, 1);
  assert.equal(state.notes.length, 1);
});

test('cartes : sanitisation des données à la création', () => {
  const roomId = 'board-card-sanitize';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, {
    type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0,
    data: {
      label: 12345,
      color: 'rouge',
      tags: ['  alpha  ', '', 'beta', 42, 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta'],
      noteId: 'identifiant invalide!',
      extra: 'conservé',
    },
  }, sceneId);

  assert.equal(card.data.label, '12345');
  assert.equal(Object.prototype.hasOwnProperty.call(card.data, 'color'), false);
  assert.deepEqual(card.data.tags, ['alpha', 'beta', '42', 'gamma', 'delta', 'epsilon', 'zeta', 'eta']);
  assert.notEqual(card.data.noteId, 'identifiant invalide!');
  assert.match(card.data.noteId, /^[a-zA-Z0-9-]{1,64}$/);
  assert.equal(card.data.extra, 'conservé');
  assert.equal(getNote(roomId, card.data.noteId).kind, 'card');

  // Couleurs valides (3, 4, 6, 8 chiffres) conservées ; tags non tableau -> [].
  for (const color of ['#abc', '#abcd', '#a1b2c3', '#a1b2c3d4']) {
    const valid = store.addElement(roomId, { type: 'card', x: 0, y: 200, width: 100, height: 100, rotation: 0, data: { color, tags: 'pas-un-tableau' } }, sceneId);
    assert.equal(valid.data.color, color);
    assert.deepEqual(valid.data.tags, []);
  }
  for (const color of ['red', '#12', '#12345', '123456', '#gggggg']) {
    const invalid = store.addElement(roomId, { type: 'card', x: 0, y: 400, width: 100, height: 100, rotation: 0, data: { color } }, sceneId);
    assert.equal(Object.prototype.hasOwnProperty.call(invalid.data, 'color'), false);
  }
});

test('cartes : la sanitisation du patch préserve les valeurs précédentes valides', () => {
  const roomId = 'board-card-patch-sanitize';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { color: '#123456', tags: ['initial'], label: 'Carte' } }, sceneId);

  const patched = store.updateElement(roomId, card.id, { data: { color: 'invalide' } }, sceneId);
  assert.equal(patched.data.color, '#123456');
  assert.deepEqual(patched.data.tags, ['initial']);

  const recolored = store.updateElement(roomId, card.id, { data: { color: '#abcdef' } }, sceneId);
  assert.equal(recolored.data.color, '#abcdef');

  // Passe aussi par patchElements.
  const batched = store.patchElements(roomId, [{ id: card.id, patch: { data: { color: 'toujours-invalide' } } }], sceneId);
  assert.equal(batched[0].data.color, '#abcdef');
});

test('cartes : un noteId pointant vers une note de journal existante n’est pas réutilisé', () => {
  const roomId = 'board-card-journal';
  const sceneId = setupRoom(roomId);
  const journalNote = store.upsertNote(roomId, { title: 'Note de journal', content: 'Contenu' }, 'Bob');

  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { noteId: journalNote.id, label: 'Carte' } }, sceneId);
  assert.notEqual(card.data.noteId, journalNote.id);

  const state = store.getRoom(roomId);
  const journal = state.notes.find((entry) => entry.id === journalNote.id);
  assert.ok(journal);
  assert.equal(journal.kind, undefined);
  assert.equal(journal.title, 'Note de journal');
  assert.equal(state.notes.filter((entry) => entry.id === journalNote.id).length, 1);
  assert.equal(state.notes.find((entry) => entry.id === card.data.noteId).kind, 'card');
});

test('cartes : updateElement avec data.label met à jour le titre de la note liée', () => {
  const roomId = 'board-card-label';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Ancien titre' } }, sceneId);
  const noteId = card.data.noteId;

  const updated = store.updateElement(roomId, card.id, { data: { label: 'Nouveau titre' } }, sceneId);
  assert.equal(updated.data.label, 'Nouveau titre');
  assert.equal(getNote(roomId, noteId).title, 'Nouveau titre');

  // Label vide : la note passe à « Sans titre ».
  store.updateElement(roomId, card.id, { data: { label: '   ' } }, sceneId);
  assert.equal(getNote(roomId, noteId).title, 'Sans titre');

  // Un label patché sur une carte pointant vers une note de journal ne la modifie pas.
  const journalNote = store.upsertNote(roomId, { title: 'Journal', content: 'Texte' });
  store.updateElement(roomId, card.id, { data: { noteId: journalNote.id } }, sceneId);
  store.updateElement(roomId, card.id, { data: { label: 'Ne pas propager' } }, sceneId);
  assert.equal(getNote(roomId, journalNote.id).title, 'Journal');
});

test('cartes : deleteElement supprime la note liée et retourne deletedNoteId', () => {
  const roomId = 'board-card-delete';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Carte' } }, sceneId);
  const noteId = card.data.noteId;

  const result = store.deleteElement(roomId, card.id, sceneId);
  assert.deepEqual(result, { id: card.id, deletedNoteId: noteId });
  const state = store.getRoom(roomId);
  assert.ok(!state.notes.some((entry) => entry.id === noteId));
  assert.ok(!getScene(state, sceneId).elements.some((entry) => entry.id === card.id));

  // Suppression d'un élément non carte : forme de retour historique.
  const note = store.addElement(roomId, { type: 'note', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: {} }, sceneId);
  assert.deepEqual(store.deleteElement(roomId, note.id, sceneId), { id: note.id });
});

test('cartes : deleteElement ne supprime pas une note de journal référencée par une carte', () => {
  const roomId = 'board-card-delete-journal';
  const sceneId = setupRoom(roomId);
  const journalNote = store.upsertNote(roomId, { title: 'Journal', content: 'Texte' });
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Carte' } }, sceneId);
  const cardNoteId = card.data.noteId;

  // On repointe manuellement la carte vers la note de journal.
  store.updateElement(roomId, card.id, { data: { noteId: journalNote.id } }, sceneId);
  const result = store.deleteElement(roomId, card.id, sceneId);
  assert.deepEqual(result, { id: card.id });

  const state = store.getRoom(roomId);
  assert.ok(state.notes.some((entry) => entry.id === journalNote.id));
  // La note carte devenue orpheline n'est pas ramassée par deleteElement.
  assert.ok(state.notes.some((entry) => entry.id === cardNoteId && entry.kind === 'card'));
});

test('cartes : deleteNote refuse de supprimer une note liée à une carte', () => {
  const roomId = 'board-card-deletenote';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Carte' } }, sceneId);

  assert.throws(
    () => store.deleteNote(roomId, card.data.noteId, AS_ADMIN),
    (error) => error.status === 400 && error.message === 'Cette note est liée à une carte : supprimez la carte depuis le tableau',
  );
  assert.ok(getNote(roomId, card.data.noteId));

  // Une note de journal reste supprimable normalement.
  const journalNote = store.upsertNote(roomId, { title: 'Journal', content: 'Texte' });
  assert.deepEqual(store.deleteNote(roomId, journalNote.id, AS_ADMIN), { id: journalNote.id });
  assert.throws(() => store.deleteNote(roomId, journalNote.id, AS_ADMIN), /introuvable/);
});

test('cartes : replaceElements ramasse les notes carte orphelines et retourne deletedNoteIds', () => {
  const roomId = 'board-card-gc';
  const sceneId = setupRoom(roomId);
  const otherScene = store.createScene(roomId, { name: 'Autre scène', visibility: 'public' });
  const cardA = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Carte A' } }, sceneId);
  const cardB = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Carte B' } }, otherScene.id);
  const journalNote = store.upsertNote(roomId, { title: 'Journal', content: 'Texte' });

  const result = store.replaceElements(roomId, [
    null,
    'entrée invalide',
    42,
    { id: 'note-simple', type: 'note', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: {} },
  ], sceneId);
  assert.deepEqual(result.elements.map((entry) => entry.id), ['note-simple']);
  assert.deepEqual(result.deletedNoteIds, [cardA.data.noteId]);

  const state = store.getRoom(roomId);
  assert.ok(!state.notes.some((entry) => entry.id === cardA.data.noteId));
  // La note référencée depuis une autre scène est conservée.
  assert.ok(state.notes.some((entry) => entry.id === cardB.data.noteId && entry.kind === 'card'));
  // Les notes de journal ne sont jamais ramassées.
  assert.ok(state.notes.some((entry) => entry.id === journalNote.id));
  // Les entrées non objets ont été filtrées.
  assert.equal(getScene(state, sceneId).elements.length, 1);

  // Remplacer la seconde scène à son tour ramasse la note B.
  const second = store.replaceElements(roomId, [], otherScene.id);
  assert.deepEqual(second.deletedNoteIds, [cardB.data.noteId]);
  assert.ok(!getNote(roomId, cardB.data.noteId));
  assert.ok(getNote(roomId, journalNote.id));
});

test('cartes : la projection reflète le titre actuel de la note liée', () => {
  const roomId = 'board-card-projection';
  const sceneId = setupRoom(roomId);
  const card = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Titre initial' } }, sceneId);
  const noteId = card.data.noteId;

  let view = store.getRoomForUser(roomId, ADMIN, { sceneId });
  assert.equal(view.elements.find((entry) => entry.id === card.id).data.label, 'Titre initial');

  // Le titre change via le journal : upsertNote préserve le kind de la note.
  store.upsertNote(roomId, { id: noteId, title: 'Titre modifié', content: 'Contenu riche' }, 'Alice', AS_ADMIN);
  assert.equal(getNote(roomId, noteId).kind, 'card');
  // L'élément stocké garde son ancien label...
  assert.equal(getElement(roomId, card.id, sceneId).data.label, 'Titre initial');
  // ...mais la projection utilise le titre de la note.
  view = store.getRoomForUser(roomId, ADMIN, { sceneId });
  assert.equal(view.elements.find((entry) => entry.id === card.id).data.label, 'Titre modifié');
  const projectedNote = view.notes.find((entry) => entry.id === noteId);
  assert.equal(projectedNote.kind, 'card');
  assert.equal(Object.prototype.hasOwnProperty.call(projectedNote, 'yjsState'), false);

  // Note introuvable : le label stocké est conservé.
  store.updateElement(roomId, card.id, { data: { noteId: 'note-inexistante' } }, sceneId);
  view = store.getRoomForUser(roomId, ADMIN, { sceneId });
  assert.equal(view.elements.find((entry) => entry.id === card.id).data.label, 'Titre initial');
});

// --- Formes étendues et garanties serveur du collage (Ctrl+C / Ctrl+V) ---------

test('formes : les kinds étendus et la couleur de fond persistent', () => {
  const roomId = 'board-shapes';
  const sceneId = setupRoom(roomId);
  for (const kind of ['rect', 'ellipse', 'triangle', 'diamond', 'hexagon', 'star']) {
    const created = store.addElement(roomId, { type: 'shape', x: 10, y: 10, width: 160, height: 150, rotation: 0, data: { shape: kind, color: '#b99c62', fill: '#334455', strokeWidth: 2 } }, sceneId);
    assert.equal(created.data.shape, kind);
    assert.equal(created.data.fill, '#334455');
    assert.equal(getElement(roomId, created.id, sceneId).data.shape, kind);
  }
  // Modification du kind et du fond via patch (édition depuis la modale).
  const target = getScene(store.getRoom(roomId), sceneId).elements[0];
  const patched = store.updateElement(roomId, target.id, { data: { shape: 'star', fill: 'transparent' } }, sceneId);
  assert.equal(patched.data.shape, 'star');
  assert.equal(patched.data.fill, 'transparent');
  // Le fond rgba historique reste accepté tel quel.
  const legacy = store.addElement(roomId, { type: 'shape', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: { shape: 'ellipse', fill: 'rgba(185,156,98,0.08)' } }, sceneId);
  assert.equal(getElement(roomId, legacy.id, sceneId).data.fill, 'rgba(185,156,98,0.08)');
});

test('collage : une carte collée avec un noteId neuf crée sa note puis accepte le contenu', () => {
  const roomId = 'board-paste-card';
  const sceneId = setupRoom(roomId);
  // Séquence du collage frontend : createElement puis saveNoteRequest (PATCH).
  const card = store.addElement(roomId, { type: 'card', x: 32, y: 32, width: 280, height: 170, rotation: 0, data: { label: 'Carte source', noteId: 'paste-note-1', color: '#d7b46a', tags: [] } }, sceneId);
  assert.equal(card.data.noteId, 'paste-note-1');
  const created = getNote(roomId, 'paste-note-1');
  assert.ok(created);
  assert.equal(created.kind, 'card');
  assert.equal(created.title, 'Carte source');
  // Le PATCH de contenu arrive après la création de la note : il la met à
  // jour sans changer son kind.
  store.upsertNote(roomId, { id: 'paste-note-1', title: 'Carte source', content: 'Contenu copié' }, 'Alice', AS_ADMIN);
  const updated = getNote(roomId, 'paste-note-1');
  assert.equal(updated.content, 'Contenu copié');
  assert.equal(updated.kind, 'card');
  // La note d'origine n'est pas partagée : deux cartes, deux notes distinctes.
  const original = store.addElement(roomId, { type: 'card', x: 0, y: 0, width: 280, height: 170, rotation: 0, data: { label: 'Carte source', noteId: 'origin-note-1' } }, sceneId);
  assert.notEqual(original.data.noteId, card.data.noteId);
  assert.ok(getNote(roomId, 'origin-note-1'));
});

test('collage : un lien collé entre deux éléments nouvellement créés est accepté', () => {
  const roomId = 'board-paste-link';
  const sceneId = setupRoom(roomId);
  const a = store.addElement(roomId, { type: 'note', x: 0, y: 0, width: 100, height: 80, rotation: 0, data: {} }, sceneId);
  const b = store.addElement(roomId, { type: 'note', x: 200, y: 0, width: 100, height: 80, rotation: 0, data: {} }, sceneId);
  const link = store.addElement(roomId, { type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, data: { from: a.id, to: b.id } }, sceneId);
  assert.equal(link.data.from, a.id);
  assert.equal(link.data.to, b.id);
  // Une extrémité inexistante reste refusée (garde-fou serveur inchangé).
  assert.throws(
    () => store.addElement(roomId, { type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, data: { from: a.id, to: 'inexistant' } }, sceneId),
    (error) => error.status === 400,
  );
});
