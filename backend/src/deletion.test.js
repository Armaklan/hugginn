import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(port) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch { /* démarrage */ }
    await sleep(100);
  }
  throw new Error('Le backend de test ne démarre pas');
}

async function api(port, route, { method = 'GET', token, body, apiKey } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(apiKey ? { 'x-api-key': apiKey } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function login(port, loginName, password) {
  const result = await api(port, '/api/auth/login', { method: 'POST', body: { login: loginName, password } });
  assert.equal(result.status, 200);
  return result.body.token;
}

function connect(port, room, name, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=${room}&name=${encodeURIComponent(name)}&token=${encodeURIComponent(token)}`);
    const timer = setTimeout(() => reject(new Error('init WebSocket non reçu')), 4000);
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'init') { clearTimeout(timer); resolve({ ws, initial: message }); }
    });
    ws.on('error', reject);
  });
}

function nextMessage(ws, type, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error(`Message ${type} non reçu`)); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === type && predicate(message)) {
        clearTimeout(timer); ws.off('message', handler); resolve(message);
      }
    }
    ws.on('message', handler);
  });
}

const nextState = (ws, predicate = () => true) =>
  nextMessage(ws, 'state', (message) => predicate(message.state)).then((message) => message.state);

test('suppression des personnages et des scènes réservée au MJ', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-deletion-'));
  const port = 46000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'secret', API_KEY: 'external-secret' },
    stdio: 'ignore',
  });
  let adminConnection;
  let playerConnection;
  t.after(async () => {
    adminConnection?.ws.close(); playerConnection?.ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);

  const adminToken = await login(port, 'admin', 'secret');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Joueur Test' } });
  const playerToken = await login(port, created.body.user.login, created.body.generatedPassword);
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'del-test', name: 'Campagne Suppression' } });
  await api(port, '/api/admin/campaigns/del-test/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, created.body.user.id] } });

  // Un template minimal pour créer des personnages.
  const imported = await api(port, '/api/admin/templates', {
    method: 'POST', token: adminToken,
    body: {
      name: 'Système Test',
      schema: {
        format: 'hugginn.character-sheet', version: 1, id: 'systeme-test', name: 'Système Test',
        sections: [{ id: 'main', title: 'Principal', elements: [{ id: 'name', label: 'Nom', type: 'text', default: 'Aventurier' }] }],
      },
    },
  });
  assert.equal(imported.status, 201);
  const templateId = imported.body.id;
  await api(port, '/api/admin/campaigns/del-test/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } });

  adminConnection = await connect(port, 'del-test', 'Admin', adminToken);
  playerConnection = await connect(port, 'del-test', 'Joueur', playerToken);
  const initialSceneId = adminConnection.initial.state.sceneId;
  assert.ok(initialSceneId);

  // --- Personnages -----------------------------------------------------------

  const hero = await api(port, '/api/rooms/del-test/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Héros' } });
  assert.equal(hero.status, 201);
  const heroId = hero.body.id;

  // Le joueur ne peut pas supprimer, même sa propre fiche : MJ uniquement.
  assert.equal((await api(port, `/api/rooms/del-test/characters/${heroId}`, { method: 'DELETE', token: playerToken })).status, 403);
  assert.equal((await api(port, `/api/rooms/del-test/characters/${heroId}`, { method: 'DELETE', apiKey: 'external-secret' })).status, 403);
  const playerDeleteError = nextMessage(playerConnection.ws, 'error', (message) => /Maître du jeu/i.test(message.error));
  playerConnection.ws.send(JSON.stringify({ type: 'character:delete', id: heroId }));
  await playerDeleteError;
  // La fiche existe toujours après ces tentatives.
  assert.ok((await api(port, '/api/rooms/del-test', { token: adminToken })).body.characters.some((c) => c.id === heroId));

  // Le MJ supprime par REST : la diffusion retire la fiche chez le joueur.
  const playerSeesRemoval = nextState(playerConnection.ws, (state) => !state.characters.some((c) => c.id === heroId));
  const deleted = await api(port, `/api/rooms/del-test/characters/${heroId}`, { method: 'DELETE', token: adminToken });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.body, { id: heroId });
  await playerSeesRemoval;
  assert.ok(!(await api(port, '/api/rooms/del-test', { token: adminToken })).body.characters.some((c) => c.id === heroId));

  // Identifiant inconnu : 404. Suppression par WebSocket : diffusée à tous.
  assert.equal((await api(port, '/api/rooms/del-test/characters/inconnu', { method: 'DELETE', token: adminToken })).status, 404);
  const second = await api(port, '/api/rooms/del-test/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Second' } });
  const adminSeesWsRemoval = nextState(adminConnection.ws, (state) => !state.characters.some((c) => c.id === second.body.id));
  const playerSeesWsRemoval = nextState(playerConnection.ws, (state) => !state.characters.some((c) => c.id === second.body.id));
  adminConnection.ws.send(JSON.stringify({ type: 'character:delete', id: second.body.id }));
  await Promise.all([adminSeesWsRemoval, playerSeesWsRemoval]);

  // --- Scènes ----------------------------------------------------------------

  const dungeon = await api(port, '/api/rooms/del-test/scenes', { method: 'POST', token: adminToken, body: { name: 'Donjon', visibility: 'public' } });
  assert.equal(dungeon.status, 201);
  const dungeonId = dungeon.body.id;
  const forest = await api(port, '/api/rooms/del-test/scenes', { method: 'POST', token: adminToken, body: { name: 'Forêt', visibility: 'public' } });
  const forestId = forest.body.id;

  // Une carte du donjon emporte sa note de contenu (kind 'card') à la suppression.
  const cardAdded = await api(port, `/api/rooms/del-test/elements?scene=${dungeonId}`, {
    method: 'POST', token: adminToken,
    body: { id: 'carte-donjon', type: 'card', x: 10, y: 10, width: 120, height: 80, rotation: 0, data: { noteId: 'note-carte-donjon', label: 'Indice' } },
  });
  assert.equal(cardAdded.status, 201);
  // La même note est référencée par une carte de la forêt : elle survivra à la
  // suppression du donjon tant que la forêt l'utilise.
  const cardForest = await api(port, `/api/rooms/del-test/elements?scene=${forestId}`, {
    method: 'POST', token: adminToken,
    body: { id: 'carte-foret', type: 'card', x: 10, y: 10, width: 120, height: 80, rotation: 0, data: { noteId: 'note-carte-donjon', label: 'Indice' } },
  });
  assert.equal(cardForest.status, 201);

  // Le joueur consulte le donjon, puis tente de le supprimer : 403 (scène
  // publique) et 404 (scène privée, sans révéler son existence).
  const playerJoinedDungeon = nextState(playerConnection.ws, (state) => state.sceneId === dungeonId);
  playerConnection.ws.send(JSON.stringify({ type: 'scene:join', sceneId: dungeonId }));
  await playerJoinedDungeon;
  assert.equal((await api(port, `/api/rooms/del-test/scenes/${dungeonId}`, { method: 'DELETE', token: playerToken })).status, 403);
  assert.equal((await api(port, `/api/rooms/del-test/scenes/${dungeonId}`, { method: 'DELETE', apiKey: 'external-secret' })).status, 403);
  const privateScene = await api(port, '/api/rooms/del-test/scenes', { method: 'POST', token: adminToken, body: { name: 'Secret', visibility: 'private' } });
  assert.equal((await api(port, `/api/rooms/del-test/scenes/${privateScene.body.id}`, { method: 'DELETE', token: playerToken })).status, 404);
  const playerSceneDeleteError = nextMessage(playerConnection.ws, 'error', (message) => /Maître du jeu/i.test(message.error));
  playerConnection.ws.send(JSON.stringify({ type: 'scene:delete', sceneId: dungeonId }));
  await playerSceneDeleteError;

  // Le MJ active le donjon puis le supprime : la scène active replie sur une
  // autre scène publique et les clients présents sont replacés.
  const playerActivated = nextState(playerConnection.ws, (state) => state.activeSceneId === dungeonId);
  await api(port, `/api/rooms/del-test/scenes/${dungeonId}/activate`, { method: 'POST', token: adminToken });
  await playerActivated;
  const playerMoved = nextState(playerConnection.ws, (state) => state.sceneId !== dungeonId && !state.scenes.some((s) => s.id === dungeonId));
  const playerNotified = nextMessage(playerConnection.ws, 'scene:changed');
  const dungeonDeleted = await api(port, `/api/rooms/del-test/scenes/${dungeonId}`, { method: 'DELETE', token: adminToken });
  assert.equal(dungeonDeleted.status, 200);
  assert.equal(dungeonDeleted.body.id, dungeonId);
  // La note carte reste référencée par la forêt : pas de suppression en cascade.
  assert.deepEqual(dungeonDeleted.body.deletedNoteIds, []);
  assert.ok(dungeonDeleted.body.activeSceneId && dungeonDeleted.body.activeSceneId !== dungeonId);
  await playerNotified;
  const movedState = await playerMoved;
  assert.ok(movedState.notes.some((note) => note.id === 'note-carte-donjon'));

  // Supprimer la forêt emporte enfin la note carte devenue orpheline.
  const forestDeleted = await api(port, `/api/rooms/del-test/scenes/${forestId}`, { method: 'DELETE', token: adminToken });
  assert.equal(forestDeleted.status, 200);
  assert.deepEqual(forestDeleted.body.deletedNoteIds, ['note-carte-donjon']);
  const roomAfter = await api(port, '/api/rooms/del-test', { token: adminToken });
  assert.ok(!roomAfter.body.notes.some((note) => note.id === 'note-carte-donjon'));
  assert.ok(!roomAfter.body.scenes.some((s) => s.id === forestId));

  // Suppression par WebSocket du MJ, puis protection de la dernière scène.
  const secretDeleted = nextState(adminConnection.ws, (state) => !state.scenes.some((s) => s.id === privateScene.body.id));
  adminConnection.ws.send(JSON.stringify({ type: 'scene:delete', sceneId: privateScene.body.id }));
  await secretDeleted;
  const lastSceneId = (await api(port, '/api/rooms/del-test', { token: adminToken })).body.scenes[0].id;
  const lastAttempt = await api(port, `/api/rooms/del-test/scenes/${lastSceneId}`, { method: 'DELETE', token: adminToken });
  assert.equal(lastAttempt.status, 400);
  assert.match(lastAttempt.body.error, /dernière scène/i);
  const wsLastError = nextMessage(adminConnection.ws, 'error', (message) => /dernière scène/i.test(message.error));
  adminConnection.ws.send(JSON.stringify({ type: 'scene:delete', sceneId: lastSceneId }));
  await wsLastError;
  // La campagne conserve sa scène restante.
  assert.equal((await api(port, '/api/rooms/del-test', { token: adminToken })).body.scenes.length, 1);
});
