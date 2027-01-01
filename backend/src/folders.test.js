import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(port) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error('Le backend de test ne démarre pas');
}

async function api(port, path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function login(port, loginName, password) {
  const result = await api(port, '/api/auth/login', { method: 'POST', body: { login: loginName, password } });
  assert.equal(result.status, 200);
  return result.body.token;
}

/** Monte un serveur de test ; la salle de démo « aldor » (4 personnages seedés,
 * admin membre et MJ par repli) sert de terrain de jeu. */
async function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-folders-'));
  const port = 40000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'secret' },
    stdio: 'ignore',
  });
  t.after(async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const adminToken = await login(port, 'admin', 'secret');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Joueuse' } });
  const playerToken = await login(port, created.body.user.login, created.body.generatedPassword);
  const members = await api(port, '/api/admin/campaigns/aldor/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, created.body.user.id] } });
  assert.equal(members.status, 200);
  return { port, adminToken, adminId, playerToken, playerId: created.body.user.id, room: 'aldor' };
}

test('dossiers de personnages : cycle de vie MJ, rangement et cascades', { timeout: 30000 }, async (t) => {
  const { port, adminToken, playerToken, room } = await setup(t);

  // Migration : une salle ancienne n'a pas de dossiers.
  const initial = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.characterFolders, []);
  assert.deepEqual(initial.body.musicFolders, []);
  assert.ok(initial.body.characters.length >= 4, 'personnages de démo présents');

  // Réservé au MJ, et nom requis.
  assert.equal((await api(port, `/api/rooms/${room}/character-folders`, { method: 'POST', token: playerToken, body: { name: 'PJ' } })).status, 403);
  assert.equal((await api(port, `/api/rooms/${room}/character-folders`, { method: 'POST', token: adminToken, body: { name: '   ' } })).status, 400);

  const pj = await api(port, `/api/rooms/${room}/character-folders`, { method: 'POST', token: adminToken, body: { name: 'PJ' } });
  assert.equal(pj.status, 201);
  assert.equal(pj.body.name, 'PJ');
  assert.deepEqual(pj.body.itemIds, []);
  const pnj = await api(port, `/api/rooms/${room}/character-folders`, { method: 'POST', token: adminToken, body: { name: 'PNJ' } });
  assert.equal(pnj.status, 201);
  const pjId = pj.body.id;
  const pnjId = pnj.body.id;

  // Renommage.
  const renamed = await api(port, `/api/rooms/${room}/character-folders/${pjId}`, { method: 'PATCH', token: adminToken, body: { name: 'Personnages joueurs' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, 'Personnages joueurs');
  assert.equal((await api(port, `/api/rooms/${room}/character-folders/inconnu`, { method: 'PATCH', token: adminToken, body: { name: 'X' } })).status, 404);
  assert.equal((await api(port, `/api/rooms/${room}/character-folders/${pjId}`, { method: 'PATCH', token: playerToken, body: { name: 'X' } })).status, 403);

  // Rangement : un personnage rejoint un dossier en un seul appel.
  const assign = await api(port, `/api/rooms/${room}/characters/lyra/folder`, { method: 'PATCH', token: adminToken, body: { folderId: pjId } });
  assert.equal(assign.status, 200);
  assert.deepEqual(assign.body, { itemId: 'lyra', folderId: pjId });
  let view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(view.body.characterFolders.find((f) => f.id === pjId).itemIds, ['lyra']);

  // Déplacement direct d'un dossier à l'autre : retiré de l'ancien.
  await api(port, `/api/rooms/${room}/characters/lyra/folder`, { method: 'PATCH', token: adminToken, body: { folderId: pnjId } });
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(view.body.characterFolders.find((f) => f.id === pjId).itemIds, []);
  assert.deepEqual(view.body.characterFolders.find((f) => f.id === pnjId).itemIds, ['lyra']);

  // Retour à « sans dossier ».
  await api(port, `/api/rooms/${room}/characters/lyra/folder`, { method: 'PATCH', token: adminToken, body: { folderId: null } });
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(view.body.characterFolders.find((f) => f.id === pnjId).itemIds, []);

  // Validations.
  assert.equal((await api(port, `/api/rooms/${room}/characters/lyra/folder`, { method: 'PATCH', token: adminToken, body: {} })).status, 400, 'folderId requis');
  assert.equal((await api(port, `/api/rooms/${room}/characters/inconnu/folder`, { method: 'PATCH', token: adminToken, body: { folderId: pjId } })).status, 404);
  assert.equal((await api(port, `/api/rooms/${room}/characters/lyra/folder`, { method: 'PATCH', token: adminToken, body: { folderId: 'inconnu' } })).status, 404);
  assert.equal((await api(port, `/api/rooms/${room}/characters/lyra/folder`, { method: 'PATCH', token: playerToken, body: { folderId: pjId } })).status, 403);

  // La campagne entière voit le rangement (vue partagée, gestion MJ seule).
  await api(port, `/api/rooms/${room}/characters/kael/folder`, { method: 'PATCH', token: adminToken, body: { folderId: pjId } });
  // Ré-affecter au même dossier est un no-op : pas de doublon dans itemIds.
  await api(port, `/api/rooms/${room}/characters/kael/folder`, { method: 'PATCH', token: adminToken, body: { folderId: pjId } });
  const playerView = await api(port, `/api/rooms/${room}`, { token: playerToken });
  assert.equal(playerView.status, 200);
  assert.deepEqual(playerView.body.characterFolders.find((f) => f.id === pjId).itemIds, ['kael']);

  // Supprimer un dossier ne supprime pas ses personnages : ils redeviennent « sans dossier ».
  const deleted = await api(port, `/api/rooms/${room}/character-folders/${pjId}`, { method: 'DELETE', token: adminToken });
  assert.equal(deleted.status, 200);
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.ok(!view.body.characterFolders.some((f) => f.id === pjId));
  assert.ok(view.body.characters.some((c) => c.id === 'kael'), 'le personnage existe toujours');
  assert.ok(view.body.characterFolders.every((f) => !f.itemIds.includes('kael')), 'kael est sans dossier');
  assert.equal((await api(port, `/api/rooms/${room}/character-folders/${pnjId}`, { method: 'DELETE', token: playerToken })).status, 403);

  // Supprimer un personnage le retire de ses dossiers.
  await api(port, `/api/rooms/${room}/characters/brom/folder`, { method: 'PATCH', token: adminToken, body: { folderId: pnjId } });
  const deleteCharacter = await api(port, `/api/rooms/${room}/characters/brom`, { method: 'DELETE', token: adminToken });
  assert.equal(deleteCharacter.status, 200);
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.ok(view.body.characterFolders.every((f) => !f.itemIds.includes('brom')), 'brom retiré de ses dossiers');
});

test('dossiers de musiques : cycle de vie MJ, rangement et cascades', { timeout: 30000 }, async (t) => {
  const { port, adminToken, playerToken, room } = await setup(t);
  const dataUrl = 'data:audio/mpeg;base64,SUQzBAAA';

  const track = await api(port, `/api/rooms/${room}/music`, { method: 'POST', token: adminToken, body: { name: 'Taverne', dataUrl } });
  assert.equal(track.status, 201);
  const trackId = track.body.id;

  // Réservé au MJ.
  assert.equal((await api(port, `/api/rooms/${room}/music-folders`, { method: 'POST', token: playerToken, body: { name: 'Ambiance' } })).status, 403);

  const folder = await api(port, `/api/rooms/${room}/music-folders`, { method: 'POST', token: adminToken, body: { name: 'Ambiance' } });
  assert.equal(folder.status, 201);
  const folderId = folder.body.id;

  const renamed = await api(port, `/api/rooms/${room}/music-folders/${folderId}`, { method: 'PATCH', token: adminToken, body: { name: 'Ambiance de taverne' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, 'Ambiance de taverne');

  // Rangement d'une piste, visible par toute la campagne.
  const assign = await api(port, `/api/rooms/${room}/music/${trackId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId } });
  assert.equal(assign.status, 200);
  assert.deepEqual(assign.body, { itemId: trackId, folderId });
  const playerView = await api(port, `/api/rooms/${room}`, { token: playerToken });
  assert.deepEqual(playerView.body.musicFolders.find((f) => f.id === folderId).itemIds, [trackId]);
  assert.equal((await api(port, `/api/rooms/${room}/music/${trackId}/folder`, { method: 'PATCH', token: playerToken, body: { folderId } })).status, 403);
  assert.equal((await api(port, `/api/rooms/${room}/music/${trackId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId: 'inconnu' } })).status, 404);
  assert.equal((await api(port, `/api/rooms/${room}/music/inconnu/folder`, { method: 'PATCH', token: adminToken, body: { folderId } })).status, 404);

  // Retrait du dossier.
  await api(port, `/api/rooms/${room}/music/${trackId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId: null } });
  let view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(view.body.musicFolders.find((f) => f.id === folderId).itemIds, []);

  // Supprimer une piste la retire de ses dossiers.
  await api(port, `/api/rooms/${room}/music/${trackId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId } });
  assert.equal((await api(port, `/api/rooms/${room}/music/${trackId}`, { method: 'DELETE', token: adminToken })).status, 200);
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.ok(view.body.musicFolders.every((f) => !f.itemIds.includes(trackId)), 'piste retirée de ses dossiers');

  // Supprimer un dossier laisse ses pistes dans la bibliothèque.
  const other = await api(port, `/api/rooms/${room}/music`, { method: 'POST', token: adminToken, body: { name: 'Combat', dataUrl } });
  await api(port, `/api/rooms/${room}/music/${other.body.id}/folder`, { method: 'PATCH', token: adminToken, body: { folderId } });
  assert.equal((await api(port, `/api/rooms/${room}/music-folders/${folderId}`, { method: 'DELETE', token: adminToken })).status, 200);
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.ok(!view.body.musicFolders.some((f) => f.id === folderId));
  assert.ok(view.body.musicTracks.some((t) => t.id === other.body.id), 'la piste existe toujours');
  assert.equal((await api(port, `/api/rooms/${room}/music-folders/${folderId}`, { method: 'DELETE', token: adminToken })).status, 404, 'dossier déjà supprimé');
});

test('dossiers de journal : rangement des notes, cascades et journals privés', { timeout: 30000 }, async (t) => {
  const { port, adminToken, adminId, playerToken, playerId, room } = await setup(t);

  // Un second membre, non autorisé sur le journal privé plus bas.
  const bob = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Bob' } });
  const bobToken = await login(port, bob.body.user.login, bob.body.generatedPassword);
  await api(port, `/api/admin/campaigns/${room}/members`, { method: 'PUT', token: adminToken, body: { userIds: [adminId, playerId, bob.body.user.id] } });

  const note = await api(port, `/api/rooms/${room}/notes`, { method: 'POST', token: adminToken, body: { title: 'Compte rendu', content: 'Session 1' } });
  assert.equal(note.status, 201);
  const noteId = note.body.id;

  // Migration : pas de dossiers au départ ; création réservée au MJ.
  const initial = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(initial.body.journalFolders, []);
  assert.equal((await api(port, `/api/rooms/${room}/journal-folders`, { method: 'POST', token: playerToken, body: { name: 'Session' } })).status, 403);

  const folder = await api(port, `/api/rooms/${room}/journal-folders`, { method: 'POST', token: adminToken, body: { name: 'Session' } });
  assert.equal(folder.status, 201);
  const folderId = folder.body.id;

  // Rangement d'une note, visible par toute la campagne.
  const assign = await api(port, `/api/rooms/${room}/notes/${noteId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId } });
  assert.equal(assign.status, 200);
  assert.deepEqual(assign.body, { itemId: noteId, folderId });
  const playerView = await api(port, `/api/rooms/${room}`, { token: playerToken });
  assert.deepEqual(playerView.body.journalFolders.find((f) => f.id === folderId).itemIds, [noteId]);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${noteId}/folder`, { method: 'PATCH', token: playerToken, body: { folderId } })).status, 403);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${noteId}/folder`, { method: 'PATCH', token: adminToken, body: {} })).status, 400, 'folderId requis');
  assert.equal((await api(port, `/api/rooms/${room}/notes/inconnu/folder`, { method: 'PATCH', token: adminToken, body: { folderId } })).status, 404);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${noteId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId: 'inconnu' } })).status, 404);

  // Les notes de cartes ne sont pas rangeables dans les dossiers de journal.
  const card = await api(port, `/api/rooms/${room}/elements`, { method: 'POST', token: adminToken, body: { type: 'card', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: { label: 'Carte' } } });
  assert.equal(card.status, 201);
  const cardNoteId = card.body.data.noteId;
  assert.ok(cardNoteId);
  const cardAssign = await api(port, `/api/rooms/${room}/notes/${cardNoteId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId } });
  assert.equal(cardAssign.status, 400, 'note de carte refusée');

  // Retrait du dossier puis suppression de la note : cascade dans les dossiers.
  await api(port, `/api/rooms/${room}/notes/${noteId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId: null } });
  let view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(view.body.journalFolders.find((f) => f.id === folderId).itemIds, []);
  await api(port, `/api/rooms/${room}/notes/${noteId}/folder`, { method: 'PATCH', token: adminToken, body: { folderId } });
  assert.equal((await api(port, `/api/rooms/${room}/notes/${noteId}`, { method: 'DELETE', token: adminToken })).status, 200);
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.ok(view.body.journalFolders.every((f) => !f.itemIds.includes(noteId)), 'note supprimée retirée de ses dossiers');

  // Journal privé rangé dans un dossier : seul le MJ et les joueurs autorisés
  // voient le dossier ; les autres ne le voient pas du tout (pas de fuite).
  const secret = await api(port, `/api/rooms/${room}/notes`, {
    method: 'POST', token: adminToken,
    body: { title: 'Secret MJ', content: 'privé', visibility: 'private', allowedUserIds: [playerId] },
  });
  assert.equal(secret.status, 201);
  const secretFolder = await api(port, `/api/rooms/${room}/journal-folders`, { method: 'POST', token: adminToken, body: { name: 'Secrets' } });
  const secretFolderId = secretFolder.body.id;
  await api(port, `/api/rooms/${room}/notes/${secret.body.id}/folder`, { method: 'PATCH', token: adminToken, body: { folderId: secretFolderId } });

  const gmView = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(gmView.body.journalFolders.find((f) => f.id === secretFolderId).itemIds, [secret.body.id]);
  const allowedView = await api(port, `/api/rooms/${room}`, { token: playerToken });
  assert.deepEqual(allowedView.body.journalFolders.find((f) => f.id === secretFolderId).itemIds, [secret.body.id], 'joueur autorisé : dossier visible');
  const bobView = await api(port, `/api/rooms/${room}`, { token: bobToken });
  assert.ok(!bobView.body.journalFolders.some((f) => f.id === secretFolderId), 'non autorisé : le dossier ne fuite pas');
  assert.ok(!bobView.body.notes.some((n) => n.id === secret.body.id));

  // Supprimer le dossier laisse ses notes dans le journal.
  assert.equal((await api(port, `/api/rooms/${room}/journal-folders/${secretFolderId}`, { method: 'DELETE', token: adminToken })).status, 200);
  view = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.ok(!view.body.journalFolders.some((f) => f.id === secretFolderId));
  assert.ok(view.body.notes.some((n) => n.id === secret.body.id), 'la note existe toujours');
});
