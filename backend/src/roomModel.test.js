import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRoom, normalizeScene, projectRoom } from './roomModel.js';

const admin = { id: 'admin-1', role: 'admin' };
const otherAdmin = { id: 'admin-2', role: 'admin' };
const player = { id: 'player-1', role: 'user' };

function legacyRoom() {
  return {
    id: 'campaign', name: 'Campagne', scene: 'Ancienne scène', chapter: 'Chapitre 1',
    board: { width: 800, height: 600, gridSize: 40, gridVisible: true },
    elements: [{ id: 'note', type: 'note', x: 10, y: 20, width: 200, height: 100, rotation: 0, data: { text: 'conservé' } }],
    characters: [], messages: [], rolls: [],
  };
}

test('une ancienne salle migre vers une scène publique sans perdre son board', () => {
  const state = normalizeRoom(legacyRoom());
  assert.equal(state.scenes.length, 1);
  assert.equal(state.activeSceneId, 'main');
  assert.equal(state.scenes[0].visibility, 'public');
  assert.equal(state.scenes[0].name, 'Ancienne scène');
  assert.equal(state.board, undefined);

  const view = projectRoom(state, player);
  assert.equal(view.sceneId, 'main');
  assert.equal(view.scene, 'Ancienne scène');
  assert.equal(view.elements[0].data.text, 'conservé');
  assert.equal(view.board.width, 800);
});

test('une scène privée est visible uniquement par son MJ créateur', () => {
  const state = normalizeRoom(legacyRoom());
  state.scenes.push(normalizeScene({ id: 'secret', name: 'Secret', visibility: 'private', ownerId: admin.id, elements: [] }, 1));
  state.scenes.push(normalizeScene({ id: 'public-2', name: 'Public 2', visibility: 'public', elements: [] }, 2));
  state.activeSceneId = 'secret';

  const ownerView = projectRoom(state, admin, { sceneId: 'secret', isGm: true });
  assert.equal(ownerView.sceneId, 'secret');
  assert.ok(ownerView.scenes.some((scene) => scene.id === 'secret'));

  for (const user of [player, otherAdmin]) {
    const view = projectRoom(state, user, { allowFallback: true });
    assert.equal(view.sceneId, 'main');
    assert.equal(view.activeSceneId, null); // l’identifiant privé n’est pas divulgué
    assert.ok(!view.scenes.some((scene) => scene.id === 'secret'));
    assert.throws(() => projectRoom(state, user, { sceneId: 'secret' }), /Scène introuvable/);
  }

  // Une clé API externe ne doit jamais devenir un contournement des scènes privées.
  const externalView = projectRoom(state, null, { fullAccess: true, allowFallback: true });
  assert.equal(externalView.sceneId, 'main');
  assert.ok(!externalView.scenes.some((scene) => scene.id === 'secret'));
  assert.throws(() => projectRoom(state, null, { sceneId: 'secret', fullAccess: true }), /Scène introuvable/);
});

test('un joueur sans scène publique reçoit une vue vide, jamais un board privé', () => {
  const state = normalizeRoom(legacyRoom());
  state.scenes[0].visibility = 'private';
  state.scenes[0].ownerId = admin.id;
  state.activeSceneId = null;
  const view = projectRoom(state, player, { allowFallback: true });
  assert.equal(view.sceneId, null);
  assert.deepEqual(view.scenes, []);
  assert.deepEqual(view.elements, []);
  assert.equal(view.scene, 'Aucune scène visible');
});
