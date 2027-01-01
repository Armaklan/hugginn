import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessNote, normalizeRoom, normalizeScene, projectRoom } from './roomModel.js';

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

test('canAccessNote : un journal privé est réservé au MJ et aux joueurs autorisés', () => {
  const privateNote = { id: 'n1', visibility: 'private', allowedUserIds: [player.id] };
  assert.equal(canAccessNote(player, privateNote), true, 'joueur autorisé');
  assert.equal(canAccessNote(otherAdmin, privateNote), false, 'autre membre non autorisé');
  assert.equal(canAccessNote(admin, privateNote, false, true), true, 'MJ de la campagne');
  assert.equal(canAccessNote(admin, privateNote, false, false), false, 'admin global sans droit MJ ici');
  assert.equal(canAccessNote(null, privateNote, true, false), false, 'clé API : jamais de privé');
  assert.equal(canAccessNote(null, privateNote), false, 'anonyme');
  assert.equal(canAccessNote(player, null), false);

  // Public : tout membre (et la clé API, comme les scènes publiques).
  const publicNote = { id: 'n2', visibility: 'public', allowedUserIds: [] };
  assert.equal(canAccessNote(player, publicNote), true);
  assert.equal(canAccessNote(null, publicNote, true), true);
  assert.equal(canAccessNote(null, publicNote), false);

  // Les notes de contenu des cartes ne sont pas des journals : règles inchangées.
  assert.equal(canAccessNote(otherAdmin, { id: 'n3', kind: 'card', visibility: 'private', allowedUserIds: [] }), true);
});

test('un journal privé n’est projeté que pour le MJ et les joueurs autorisés', () => {
  const state = normalizeRoom({
    ...legacyRoom(),
    notes: [
      { id: 'pub', title: 'Public', content: 'pour tous', author: 'MJ', createdAt: '', updatedAt: '' },
      { id: 'priv', title: 'Privé', content: 'secret', author: 'MJ', visibility: 'private', allowedUserIds: [player.id], yjsState: 'AA==', createdAt: '', updatedAt: '' },
      { id: 'priv-mj', title: 'Privé MJ', content: 'secret MJ', author: 'MJ', visibility: 'private', allowedUserIds: [], createdAt: '', updatedAt: '' },
    ],
  });

  // Migration : les anciennes notes sans visibilité sont publiques.
  assert.equal(state.notes.find((note) => note.id === 'pub').visibility, 'public');
  assert.deepEqual(state.notes.find((note) => note.id === 'pub').allowedUserIds, []);

  const gmView = projectRoom(state, admin, { isGm: true });
  assert.deepEqual(gmView.notes.map((note) => note.id).sort(), ['priv', 'priv-mj', 'pub']);
  assert.deepEqual(gmView.notes.find((note) => note.id === 'priv').allowedUserIds, [player.id], 'le MJ voit la liste des autorisés');
  assert.equal(gmView.notes.find((note) => note.id === 'priv').yjsState, undefined, 'yjsState reste interne');

  const playerView = projectRoom(state, player);
  assert.deepEqual(playerView.notes.map((note) => note.id).sort(), ['priv', 'pub']);
  assert.equal(playerView.notes.find((note) => note.id === 'priv').allowedUserIds, undefined, 'liste réservée au MJ');
  assert.equal(playerView.notes.find((note) => note.id === 'priv').visibility, 'private', 'le joueur autorisé sait que la note est privée');

  const otherView = projectRoom(state, otherAdmin);
  assert.deepEqual(otherView.notes.map((note) => note.id), ['pub'], 'ni le contenu ni l’existence du privé ne fuient');

  // Clé API externe : uniquement le public, comme pour les scènes.
  const externalView = projectRoom(state, null, { fullAccess: true });
  assert.deepEqual(externalView.notes.map((note) => note.id), ['pub']);
});

test('les dossiers de campagne se normalisent (orphelins, doublons) et se projettent', () => {
  const state = normalizeRoom({
    ...legacyRoom(),
    characters: [{ id: 'c1', name: 'Un' }, { id: 'c2', name: 'Deux' }],
    characterFolders: [
      { id: 'f1', name: 'PJ', itemIds: ['c1', 'inconnu', 'c1'] },
      { id: 'f1', name: 'Doublon', itemIds: ['c2'] },
      { id: 'f2', name: 'PNJ', itemIds: ['c1'] },
      null,
      { id: 'f3', itemIds: [] },
    ],
  });

  // Anciennes salles : les collections démarrent vides.
  assert.deepEqual(state.musicFolders, []);

  assert.equal(state.characterFolders.length, 4, 'entrée invalide ignorée');
  const [f1, f1bis, f2, f3] = state.characterFolders;
  assert.equal(f1.name, 'PJ');
  assert.deepEqual(f1.itemIds, ['c1'], 'élément inconnu et doublon retirés');
  assert.notEqual(f1bis.id, 'f1', 'identifiant de dossier dédoublonné');
  assert.deepEqual(f1bis.itemIds, ['c2']);
  assert.deepEqual(f2.itemIds, [], 'un élément n’appartient qu’à un seul dossier (le premier gagne)');
  assert.equal(f3.name, 'Dossier 4', 'nom de repli');

  // Projection : les dossiers sont visibles par tout membre de la campagne.
  const view = projectRoom(state, player);
  assert.equal(view.characterFolders.length, 4);
  assert.deepEqual(view.characterFolders[0].itemIds, ['c1']);
  assert.deepEqual(view.musicFolders, []);
});

test('les dossiers de journal excluent les notes de cartes et ne fuient pas les journals privés', () => {
  const state = normalizeRoom({
    ...legacyRoom(),
    notes: [
      { id: 'n1', title: 'Public', content: '', author: 'MJ', createdAt: '', updatedAt: '' },
      { id: 'n2', title: 'Privé', content: '', author: 'MJ', visibility: 'private', allowedUserIds: [player.id], createdAt: '', updatedAt: '' },
      { id: 'n3', title: 'Carte', content: '', author: 'MJ', kind: 'card', createdAt: '', updatedAt: '' },
    ],
    journalFolders: [
      { id: 'f1', name: 'Session', itemIds: ['n1', 'n3', 'inconnu'] },
      { id: 'f2', name: 'Secrets', itemIds: ['n2'] },
    ],
  });

  // Normalisation : note de carte et identifiant inconnu retirés.
  assert.deepEqual(state.journalFolders[0].itemIds, ['n1']);
  assert.deepEqual(state.journalFolders[1].itemIds, ['n2']);

  // MJ : tout est visible.
  const gmView = projectRoom(state, admin, { isGm: true });
  assert.deepEqual(gmView.journalFolders.map((folder) => folder.id), ['f1', 'f2']);

  // Joueur autorisé sur le journal privé : les deux dossiers sont visibles.
  const playerView = projectRoom(state, player);
  assert.deepEqual(playerView.journalFolders.map((folder) => folder.id), ['f1', 'f2']);
  assert.deepEqual(playerView.journalFolders[1].itemIds, ['n2']);

  // Autre membre : le dossier ne contenant que le journal privé n'est pas
  // projeté (cela révèlerait son existence) ; l'autre reste, filtré.
  const otherView = projectRoom(state, otherAdmin);
  assert.deepEqual(otherView.journalFolders.map((folder) => folder.id), ['f1']);
  assert.deepEqual(otherView.journalFolders[0].itemIds, ['n1']);
});
