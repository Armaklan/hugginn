import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-board-links-'));
process.env.DATA_DIR = directory;
const store = await import('./store.js');

const ADMIN = { id: 'admin-1', role: 'admin' };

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

function addPair(roomId, sceneId) {
  const a = store.addElement(roomId, { type: 'token', x: 100, y: 100, width: 80, height: 80, rotation: 0, data: { label: 'A' } }, sceneId);
  const b = store.addElement(roomId, { type: 'note', x: 500, y: 300, width: 200, height: 120, rotation: 0, data: { text: 'B' } }, sceneId);
  return [a, b];
}

// --- Création et validation --------------------------------------------------

test('liens : addElement crée un lien assaini avec rectangle recalculé', () => {
  const roomId = 'link-create';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);

  const link = store.addElement(roomId, { type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, data: { from: a.id, to: b.id, label: '  Menace  ', curve: 0.3, arrowTo: true, color: '#d47b6d' } }, sceneId);
  assert.equal(link.type, 'link');
  assert.equal(link.data.from, a.id);
  assert.equal(link.data.to, b.id);
  assert.equal(link.data.label, 'Menace');
  assert.equal(link.data.curve, 0.3);
  assert.equal(link.data.arrowTo, true);
  assert.equal(link.data.arrowFrom, false);
  assert.equal(link.data.color, '#d47b6d');
  assert.equal(link.data.dashed, false);
  // Rectangle stocké recalculé depuis la géométrie courante (plus le 1×1 envoyé).
  assert.ok(link.width > 100 && link.height > 50);
  const stored = getElement(roomId, link.id, sceneId);
  assert.deepEqual(stored.data, link.data);
});

test('liens : valeurs par défaut appliquéess à la création', () => {
  const roomId = 'link-defaults';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id } }, sceneId);
  assert.equal(link.data.color, '#d7b46a');
  assert.equal(link.data.strokeWidth, 2.5);
  assert.equal(link.data.curve, 0.18);
  assert.equal(link.data.fontSize, 13);
  assert.equal(link.data.arrowFrom, false);
  assert.equal(link.data.arrowTo, false);
  assert.equal(link.data.label, '');
});

test('liens : extrémités invalides refusées (400)', () => {
  const roomId = 'link-invalid';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id } }, sceneId);

  for (const data of [
    { from: 'inconnu', to: b.id },
    { from: a.id, to: 'inconnu' },
    { from: a.id, to: a.id },
    { from: a.id }, // cible manquante
    { to: b.id }, // source manquante
    { from: 42, to: b.id },
    { from: link.id, to: b.id }, // un lien ne peut pas être une extrémité
    null,
  ]) {
    assert.throws(
      () => store.addElement(roomId, { type: 'link', data }, sceneId),
      (error) => error.status === 400,
      `data=${JSON.stringify(data)}`,
    );
  }
  // Aucun lien partiel ne subsiste après les échecs.
  const links = getScene(store.getRoom(roomId), sceneId).elements.filter((entry) => entry.type === 'link');
  assert.equal(links.length, 1);
});

test('liens : champs optionnels bornés et assainis', () => {
  const roomId = 'link-sanitize';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, {
    type: 'link',
    data: { from: a.id, to: b.id, color: 'rouge', strokeWidth: 999, curve: -42, fontSize: 2, label: 12345, arrowFrom: 'oui', dashed: 1 },
  }, sceneId);
  assert.equal(link.data.color, '#d7b46a');
  assert.equal(link.data.strokeWidth, 12);
  assert.equal(link.data.curve, -1);
  assert.equal(link.data.fontSize, 8);
  assert.equal(link.data.label, '');
  assert.equal(link.data.arrowFrom, false);
  assert.equal(link.data.dashed, false);
});

// --- Modification ------------------------------------------------------------

test('liens : updateElement fusionne et réassainit les données', () => {
  const roomId = 'link-patch';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id, label: 'Initial' } }, sceneId);

  const patched = store.updateElement(roomId, link.id, { data: { label: 'Nouveau', arrowTo: true, curve: 0.6 } }, sceneId);
  assert.equal(patched.data.label, 'Nouveau');
  assert.equal(patched.data.arrowTo, true);
  assert.equal(patched.data.curve, 0.6);
  // Champs non touchés conservés.
  assert.equal(patched.data.from, a.id);
  assert.equal(patched.data.color, '#d7b46a');

  // Recâblage vers une autre extrémité valide.
  const c = store.addElement(roomId, { type: 'token', x: 900, y: 100, width: 80, height: 80, rotation: 0, data: {} }, sceneId);
  const rewired = store.updateElement(roomId, link.id, { data: { to: c.id } }, sceneId);
  assert.equal(rewired.data.to, c.id);

  // Extrémité invalide dans le patch : refusé, aucune mutation partielle.
  const before = store.getRoom(roomId).revision;
  assert.throws(() => store.updateElement(roomId, link.id, { data: { to: 'inconnu' } }, sceneId), (error) => error.status === 400);
  assert.equal(store.getRoom(roomId).revision, before);
  assert.equal(getElement(roomId, link.id, sceneId).data.to, c.id);

  // Passe aussi par patchElements (une seule révision pour le lot).
  const batched = store.patchElements(roomId, [
    { id: link.id, patch: { data: { label: 'Lot', arrowFrom: true } } },
    { id: a.id, patch: { x: 150 } },
  ], sceneId);
  assert.equal(batched.length, 2);
  assert.equal(getElement(roomId, link.id, sceneId).data.label, 'Lot');
  assert.equal(getElement(roomId, link.id, sceneId).data.arrowFrom, true);
});

test('liens : déplacer une extrémité rectifie le rectangle stocké et agrandit les bornes', () => {
  const roomId = 'link-follow';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id, curve: 0.4 } }, sceneId);
  const before = getElement(roomId, link.id, sceneId);

  store.updateElement(roomId, b.id, { x: 3000, y: 2000 }, sceneId);
  const after = getElement(roomId, link.id, sceneId);
  assert.notDeepEqual(
    { x: after.x, y: after.y, width: after.width, height: after.height },
    { x: before.x, y: before.y, width: before.width, height: before.height },
  );
  // Les bornes du monde incluent la nouvelle géométrie du lien.
  const board = getScene(store.getRoom(roomId), sceneId).board;
  assert.ok(board.bounds.maxX >= 3000 + 200, `maxX=${board.bounds.maxX}`);
  assert.ok(board.bounds.maxY >= 2000 + 120, `maxY=${board.bounds.maxY}`);
});

test('liens : la création agrandit les bornes au-delà des extrémités (renflement)', () => {
  const roomId = 'link-bounds';
  const sceneId = setupRoom(roomId);
  // Paire proche du bord bas, paire proche du bord haut.
  const basA = store.addElement(roomId, { type: 'token', x: 400, y: 900, width: 80, height: 80, rotation: 0, data: {} }, sceneId);
  const basB = store.addElement(roomId, { type: 'token', x: 800, y: 900, width: 80, height: 80, rotation: 0, data: {} }, sceneId);
  const hautA = store.addElement(roomId, { type: 'token', x: 400, y: 20, width: 80, height: 80, rotation: 0, data: {} }, sceneId);
  const hautB = store.addElement(roomId, { type: 'token', x: 800, y: 20, width: 80, height: 80, rotation: 0, data: {} }, sceneId);
  const before = getScene(store.getRoom(roomId), sceneId).board.bounds;
  // Courbure maximale : le renflement perpendiculaire dépasse les jetons.
  store.addElement(roomId, { type: 'link', data: { from: basA.id, to: basB.id, curve: 1, label: 'Un libellé assez long pour déborder' } }, sceneId);
  store.addElement(roomId, { type: 'link', data: { from: hautA.id, to: hautB.id, curve: -1 } }, sceneId);
  const after = getScene(store.getRoom(roomId), sceneId).board.bounds;
  assert.ok(after.maxY > before.maxY, `maxY ${before.maxY} -> ${after.maxY}`);
  assert.ok(after.minY < before.minY, `minY ${before.minY} -> ${after.minY}`);
});

// --- Suppression -------------------------------------------------------------

test('liens : supprimer une extrémité supprime les liens attachés en cascade', () => {
  const roomId = 'link-cascade';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const c = store.addElement(roomId, { type: 'token', x: 900, y: 100, width: 80, height: 80, rotation: 0, data: {} }, sceneId);
  const linkAB = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id } }, sceneId);
  const linkBC = store.addElement(roomId, { type: 'link', data: { from: b.id, to: c.id } }, sceneId);
  const linkAC = store.addElement(roomId, { type: 'link', data: { from: a.id, to: c.id } }, sceneId);

  const result = store.deleteElement(roomId, b.id, sceneId);
  assert.deepEqual(result.deletedLinkIds.sort(), [linkAB.id, linkBC.id].sort());
  const elements = getScene(store.getRoom(roomId), sceneId).elements;
  assert.ok(!elements.some((entry) => entry.id === b.id));
  assert.ok(!elements.some((entry) => entry.id === linkAB.id));
  assert.ok(!elements.some((entry) => entry.id === linkBC.id));
  // Le lien entre a et c survit.
  assert.ok(elements.some((entry) => entry.id === linkAC.id));
});

test('liens : supprimer un lien seul ne touche pas aux extrémités', () => {
  const roomId = 'link-delete';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id } }, sceneId);

  const result = store.deleteElement(roomId, link.id, sceneId);
  assert.deepEqual(result, { id: link.id });
  const elements = getScene(store.getRoom(roomId), sceneId).elements;
  assert.ok(elements.some((entry) => entry.id === a.id));
  assert.ok(elements.some((entry) => entry.id === b.id));
  assert.ok(!elements.some((entry) => entry.id === link.id));
});

test('liens : replaceElements ramasse les liens orphelins et retourne deletedLinkIds', () => {
  const roomId = 'link-gc';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id, label: 'Garde' } }, sceneId);
  const keepA = getElement(roomId, a.id, sceneId);
  const staleLink = getElement(roomId, link.id, sceneId);

  // Remplacement qui conserve a et le lien, mais pas b : le lien présent dans
  // l'entrée est orphelin, il est ramassé et signalé.
  const result = store.replaceElements(roomId, [keepA, staleLink], sceneId);
  assert.deepEqual(result.deletedLinkIds, [link.id]);
  assert.deepEqual(result.elements.map((entry) => entry.id), [a.id]);

  // Un lien simplement absent de l'entrée disparaît sans bruit (comme tout
  // élément non inclus dans le remplacement).
  const [a2, b2] = addPair(roomId, sceneId);
  const link2 = store.addElement(roomId, { type: 'link', data: { from: a2.id, to: b2.id } }, sceneId);
  const keepA2 = getElement(roomId, a2.id, sceneId);
  const keepB2 = getElement(roomId, b2.id, sceneId);
  const second = store.replaceElements(roomId, [keepA2, keepB2], sceneId);
  assert.equal(second.deletedLinkIds, undefined);
  assert.ok(!second.elements.some((entry) => entry.id === link2.id));

  // Remplacement conservant extrémités et lien : tout est gardé.
  const link3 = store.addElement(roomId, { type: 'link', data: { from: a2.id, to: b2.id } }, sceneId);
  const scene = getScene(store.getRoom(roomId), sceneId);
  const third = store.replaceElements(roomId, scene.elements, sceneId);
  assert.equal(third.deletedLinkIds, undefined);
  assert.ok(third.elements.some((entry) => entry.id === link3.id));
});

// --- Verrou, projection, persistance ------------------------------------------

test('liens : un lien verrouillé refuse les patchs géométriques mais accepte son libellé', () => {
  const roomId = 'link-locked';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id } }, sceneId);
  store.updateElement(roomId, link.id, { locked: true }, sceneId);

  assert.throws(() => store.updateElement(roomId, link.id, { x: 500 }, sceneId), /verrouillé/);
  const patched = store.updateElement(roomId, link.id, { data: { label: 'Toujours modifiable' } }, sceneId);
  assert.equal(patched.data.label, 'Toujours modifiable');
});

test('liens : la projection et la persistance incluent les liens', async () => {
  const roomId = 'link-projection';
  const sceneId = setupRoom(roomId);
  const [a, b] = addPair(roomId, sceneId);
  const link = store.addElement(roomId, { type: 'link', data: { from: a.id, to: b.id, label: 'Visible' } }, sceneId);

  const view = store.getRoomForUser(roomId, ADMIN, { sceneId });
  const projected = view.elements.find((entry) => entry.id === link.id);
  assert.ok(projected);
  assert.equal(projected.data.label, 'Visible');
  assert.equal(projected.type, 'link');

  // Persistance : flush puis rechargement depuis le disque.
  store.flush();
  const raw = JSON.parse(fs.readFileSync(path.join(directory, `${roomId}.json`), 'utf8'));
  const storedScene = raw.scenes.find((scene) => scene.id === sceneId);
  assert.ok(storedScene.elements.some((entry) => entry.id === link.id && entry.type === 'link'));
});
