import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { normalizeBoard } from './geometry.js';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(port) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error('Le backend de test ne démarre pas');
}

async function api(port, path, { method = 'GET', token, body, apiKey } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(apiKey ? { 'x-api-key': apiKey } : {}) },
    body: body ? JSON.stringify(body) : undefined,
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
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=${room}&name=${encodeURIComponent(name)}&token=${token}`);
    let lastState = null;
    const timer = setTimeout(() => reject(new Error('Connexion WebSocket trop longue')), 4000);
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'init' || message.type === 'state') lastState = message.state;
      if (message.type === 'init') {
        clearTimeout(timer);
        resolve({ ws, initial: message, lastState: () => lastState });
      }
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

test('navigation individuelle, activation collective et confidentialité des scènes', { timeout: 25000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-scenes-'));
  const port = 45000 + Math.floor(Math.random() * 1000);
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
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'scenetest', name: 'Campagne Scènes' } });
  await api(port, '/api/admin/campaigns/scenetest/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, created.body.user.id] } });

  adminConnection = await connect(port, 'scenetest', 'Admin', adminToken);
  playerConnection = await connect(port, 'scenetest', 'Joueur', playerToken);
  const initialSceneId = adminConnection.initial.state.sceneId;
  assert.ok(initialSceneId);
  assert.equal(playerConnection.initial.state.sceneId, initialSceneId);

  // L’admin crée une scène publique avec un nouveau tableau blanc.
  const playerSeesCreation = nextState(playerConnection.ws, (state) => state.scenes.some((scene) => scene.name === 'Donjon'));
  const createdScene = await api(port, '/api/rooms/scenetest/scenes', {
    method: 'POST', token: adminToken,
    body: { name: 'Donjon', chapter: 'Chapitre 2', visibility: 'public' },
  });
  assert.equal(createdScene.status, 201);
  const dungeonId = createdScene.body.id;
  await playerSeesCreation;

  // Le joueur navigue seul : l’admin reste sur la scène initiale.
  const playerJoined = nextState(playerConnection.ws, (state) => state.sceneId === dungeonId);
  playerConnection.ws.send(JSON.stringify({ type: 'scene:join', sceneId: dungeonId }));
  const dungeonView = await playerJoined;
  assert.equal(dungeonView.activeSceneId, initialSceneId); // la navigation ne diffuse pas
  assert.deepEqual(dungeonView.elements, []);
  await sleep(80);
  assert.equal(adminConnection.lastState().sceneId, initialSceneId);

  // Les éléments sont bien propres à chaque tableau blanc.
  const added = await api(port, `/api/rooms/scenetest/elements?scene=${initialSceneId}`, {
    method: 'POST', token: adminToken,
    body: { id: 'note-initiale', type: 'note', x: 10, y: 10, width: 200, height: 100, rotation: 0, data: { text: 'Initiale' } },
  });
  assert.equal(added.status, 201);
  const playerDungeon = await api(port, `/api/rooms/scenetest?scene=${dungeonId}`, { token: playerToken });
  const playerInitial = await api(port, `/api/rooms/scenetest?scene=${initialSceneId}`, { token: playerToken });
  assert.ok(!playerDungeon.body.elements.some((element) => element.id === 'note-initiale'));
  assert.ok(playerInitial.body.elements.some((element) => element.id === 'note-initiale'));

  // L’activation déplace les deux clients, même si le joueur consultait ailleurs.
  const adminActivated = nextMessage(adminConnection.ws, 'scene:activated', (message) => message.sceneId === dungeonId);
  const playerActivated = nextMessage(playerConnection.ws, 'scene:activated', (message) => message.sceneId === dungeonId);
  const adminMoved = nextState(adminConnection.ws, (state) => state.sceneId === dungeonId && state.activeSceneId === dungeonId);
  const playerMoved = nextState(playerConnection.ws, (state) => state.sceneId === dungeonId && state.activeSceneId === dungeonId);
  adminConnection.ws.send(JSON.stringify({ type: 'scene:activate', sceneId: dungeonId }));
  await Promise.all([adminActivated, playerActivated, adminMoved, playerMoved]);

  // Réactiver la même scène doit quand même ramener un joueur parti ailleurs.
  const playerBack = nextState(playerConnection.ws, (state) => state.sceneId === initialSceneId);
  playerConnection.ws.send(JSON.stringify({ type: 'scene:join', sceneId: initialSceneId }));
  await playerBack;
  const revisionBeforeReactivation = adminConnection.lastState().revision;
  const adminReactivated = nextMessage(adminConnection.ws, 'scene:activated', (message) => message.sceneId === dungeonId);
  const playerReactivated = nextMessage(playerConnection.ws, 'scene:activated', (message) => message.sceneId === dungeonId);
  const adminRejoin = nextState(adminConnection.ws, (state) => state.sceneId === dungeonId && state.revision > revisionBeforeReactivation);
  const playerRejoin = nextState(playerConnection.ws, (state) => state.sceneId === dungeonId && state.revision > revisionBeforeReactivation);
  adminConnection.ws.send(JSON.stringify({ type: 'scene:activate', sceneId: dungeonId }));
  await Promise.all([adminReactivated, playerReactivated, adminRejoin, playerRejoin]);

  // Une scène privée n’apparaît pas dans la projection du joueur.
  const privateScene = await api(port, '/api/rooms/scenetest/scenes', {
    method: 'POST', token: adminToken, body: { name: 'Préparation secrète', visibility: 'private' },
  });
  assert.equal(privateScene.status, 201);
  const privateId = privateScene.body.id;
  const adminRoom = await api(port, '/api/rooms/scenetest', { token: adminToken });
  const playerRoom = await api(port, '/api/rooms/scenetest', { token: playerToken });
  assert.ok(adminRoom.body.scenes.some((scene) => scene.id === privateId));
  assert.ok(!playerRoom.body.scenes.some((scene) => scene.id === privateId));
  assert.equal((await api(port, `/api/rooms/scenetest?scene=${privateId}`, { token: playerToken })).status, 404);
  const externalRoom = await api(port, '/api/rooms/scenetest', { apiKey: 'external-secret' });
  assert.equal(externalRoom.status, 200);
  assert.ok(!externalRoom.body.scenes.some((scene) => scene.id === privateId));
  assert.equal((await api(port, `/api/rooms/scenetest?scene=${privateId}`, { apiKey: 'external-secret' })).status, 404);

  const privateJoinError = nextMessage(playerConnection.ws, 'error', (message) => /introuvable/i.test(message.error));
  playerConnection.ws.send(JSON.stringify({ type: 'scene:join', sceneId: privateId }));
  await privateJoinError;
  assert.equal((await api(port, '/api/rooms/scenetest/scenes', { method: 'POST', token: playerToken, body: { name: 'Interdite' } })).status, 403);
  assert.equal((await api(port, `/api/rooms/scenetest/scenes/${dungeonId}/activate`, { method: 'POST', token: playerToken })).status, 403);
  assert.equal((await api(port, `/api/rooms/scenetest/scenes/${privateId}/activate`, { method: 'POST', token: adminToken })).status, 400);

  // Rendre privée la scène active retire les joueurs et les replace sur une scène publique.
  const playerFallbackNotice = nextMessage(playerConnection.ws, 'scene:changed', (message) => message.reason === 'visibility');
  const playerFallback = nextState(playerConnection.ws, (state) => state.sceneId === initialSceneId);
  const madePrivate = await api(port, `/api/rooms/scenetest/scenes/${dungeonId}`, {
    method: 'PATCH', token: adminToken, body: { visibility: 'private' },
  });
  assert.equal(madePrivate.status, 200);
  await playerFallbackNotice;
  const fallbackState = await playerFallback;
  assert.ok(!fallbackState.scenes.some((scene) => scene.id === dungeonId));
  assert.equal(fallbackState.activeSceneId, initialSceneId);
});

test('normalizeBoard normalise la couleur de fond (vide = couleur du thème)', () => {
  assert.equal(normalizeBoard({}).backgroundColor, '');
  assert.equal(normalizeBoard({ backgroundColor: '#AABBCC' }).backgroundColor, '#aabbcc');
  assert.equal(normalizeBoard({ backgroundColor: '#abc' }).backgroundColor, '#abc');
  assert.equal(normalizeBoard({ backgroundColor: '' }).backgroundColor, '');
  assert.equal(normalizeBoard({ backgroundColor: 'red' }).backgroundColor, '');
  assert.equal(normalizeBoard({ backgroundColor: 42 }).backgroundColor, '');
  // Les autres champs du board sont préservés.
  const board = normalizeBoard({ width: 800, height: 600, gridSize: 64, backgroundColor: '#123456' });
  assert.equal(board.width, 800);
  assert.equal(board.gridSize, 64);
  assert.equal(board.backgroundColor, '#123456');
});

test('couleur de fond de scène : réservée au MJ, validée, repli thème', { timeout: 25000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-scene-bg-'));
  const port = 46000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'secret' },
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
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'bgtest', name: 'Campagne Fond' } });
  await api(port, '/api/admin/campaigns/bgtest/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, created.body.user.id] } });

  adminConnection = await connect(port, 'bgtest', 'Admin', adminToken);
  playerConnection = await connect(port, 'bgtest', 'Joueur', playerToken);
  const sceneId = adminConnection.initial.state.sceneId;

  // Valeur par défaut du board neuf, projetée aussi dans la liste des scènes.
  const initial = await api(port, '/api/rooms/bgtest', { token: playerToken });
  assert.equal(initial.body.board.backgroundColor, '#171b22');
  assert.equal(initial.body.scenes[0].backgroundColor, '#171b22');

  // Le MJ change la couleur via la configuration de scène (normalisée en minuscules).
  const patched = await api(port, `/api/rooms/bgtest/scenes/${sceneId}`, { method: 'PATCH', token: adminToken, body: { backgroundColor: '#AABBCC' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.backgroundColor, '#aabbcc');
  const afterPatch = await api(port, '/api/rooms/bgtest', { token: playerToken });
  assert.equal(afterPatch.body.board.backgroundColor, '#aabbcc');
  assert.equal(afterPatch.body.scenes[0].backgroundColor, '#aabbcc');

  // Couleur invalide refusée.
  assert.equal((await api(port, `/api/rooms/bgtest/scenes/${sceneId}`, { method: 'PATCH', token: adminToken, body: { backgroundColor: 'rouge' } })).status, 400);

  // Repli thème : '' est accepté et projeté.
  const themed = await api(port, `/api/rooms/bgtest/scenes/${sceneId}`, { method: 'PATCH', token: adminToken, body: { backgroundColor: '' } });
  assert.equal(themed.status, 200);
  assert.equal(themed.body.backgroundColor, '');
  assert.equal((await api(port, '/api/rooms/bgtest', { token: adminToken })).body.board.backgroundColor, '');

  // Un joueur ne peut pas changer la couleur via la route de scène...
  assert.equal((await api(port, `/api/rooms/bgtest/scenes/${sceneId}`, { method: 'PATCH', token: playerToken, body: { backgroundColor: '#000000' } })).status, 403);
  // ...ni via la route board : le champ est ignoré pour les non-MJ, le reste collaboratif.
  const playerBoard = await api(port, '/api/rooms/bgtest/board', { method: 'PUT', token: playerToken, body: { backgroundColor: '#000000', gridSize: 64 } });
  assert.equal(playerBoard.status, 200);
  assert.equal(playerBoard.body.board.backgroundColor, '');
  assert.equal(playerBoard.body.board.gridSize, 64);

  // ...ni via WebSocket.
  playerConnection.ws.send(JSON.stringify({ type: 'board:update', patch: { backgroundColor: '#000000' }, sceneId }));
  await sleep(150);
  assert.equal((await api(port, '/api/rooms/bgtest', { token: adminToken })).body.board.backgroundColor, '');

  // Le MJ peut aussi passer par la route board.
  const gmBoard = await api(port, '/api/rooms/bgtest/board', { method: 'PUT', token: adminToken, body: { backgroundColor: '#123456' } });
  assert.equal(gmBoard.status, 200);
  assert.equal(gmBoard.body.board.backgroundColor, '#123456');

  // Création de scène avec couleur de fond (validée).
  const createdScene = await api(port, '/api/rooms/bgtest/scenes', { method: 'POST', token: adminToken, body: { name: 'Aube', visibility: 'public', backgroundColor: '#f4eddb' } });
  assert.equal(createdScene.status, 201);
  assert.equal(createdScene.body.backgroundColor, '#f4eddb');
  assert.equal((await api(port, '/api/rooms/bgtest/scenes', { method: 'POST', token: adminToken, body: { name: 'Nuit', visibility: 'public', backgroundColor: 'pas-une-couleur' } })).status, 400);
});
