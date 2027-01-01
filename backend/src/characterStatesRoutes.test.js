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
const example = JSON.parse(fs.readFileSync(new URL('../../examples/fabula-ultima.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(port) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch { /* démarrage */ }
    await sleep(100);
  }
  throw new Error('Le backend de test ne démarre pas');
}

async function api(port, route, { method = 'GET', token, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function login(port, loginName, password) {
  const result = await api(port, '/api/auth/login', { method: 'POST', body: { login: loginName, password } });
  assert.equal(result.status, 200);
  return result.body.token;
}

function connect(port, room, token, name) {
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

function nextMessage(ws, predicate, description) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error(description)); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (predicate(message)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(message);
      }
    }
    ws.on('message', handler);
  });
}

test('états actifs : cycle de vie et permissions (le droit d’éditer suffit)', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-states-routes-'));
  const port = 44000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  let playerSocket;
  let adminSocket;
  t.after(async () => {
    playerSocket?.close(); adminSocket?.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const adminToken = await login(port, 'chef', 'secret-admin');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'states', name: 'Campagne des états' } });
  const createdUser = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Léa' } });
  const playerToken = await login(port, createdUser.body.user.login, createdUser.body.generatedPassword);
  const otherUser = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Bob' } });
  const otherToken = await login(port, otherUser.body.user.login, otherUser.body.generatedPassword);
  await api(port, '/api/admin/campaigns/states/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, createdUser.body.user.id, otherUser.body.user.id] } });

  // Template avec états et action paramétrée (exemple Fabula).
  const template = example;
  const imported = await api(port, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Fabula États', schema: template } });
  assert.equal(imported.status, 201);
  const templateId = imported.body.id;
  await api(port, '/api/admin/campaigns/states/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } });

  const created = await api(port, '/api/rooms/states/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Lyra' } });
  assert.equal(created.status, 201);
  const characterId = created.body.id;
  assert.deepEqual(created.body.states, []);
  // Tous les états du template sont visibles par le joueur, sans réserve MJ.
  assert.deepEqual(created.body.sheet.states.map((state) => state.id), example.states.map((state) => state.id));

  // Le propriétaire applique un état : le résumé recalcule les maximums.
  const applied = await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { states: ['affaibli'] } });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.body.states, ['affaibli']);
  assert.equal(applied.body.maxHp, 35, 'pv.max = niveau + 5 * (pui - 2) + bonus_pv');
  assert.equal(applied.body.values.pui, 8, 'la valeur stockée ne change pas');

  // États inconnus, doublons et formats invalides.
  assert.equal((await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { states: ['inconnu'] } })).status, 400);
  assert.equal((await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { states: 'affaibli' } })).status, 400);
  const deduped = await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { states: ['ralenti', 'ralenti'] } });
  assert.equal(deduped.status, 200);
  assert.deepEqual(deduped.body.states, ['ralenti']);

  // Un joueur non propriétaire ne peut pas modifier les états.
  assert.equal((await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: otherToken, body: { states: ['enrage'] } })).status, 403);

  // L'admin applique des états : visibles par tout le monde.
  const gmApplied = await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: adminToken, body: { states: ['ralenti', 'enrage'] } });
  assert.equal(gmApplied.status, 200);
  assert.deepEqual(gmApplied.body.states, ['ralenti', 'enrage']);
  const playerRoom = await api(port, '/api/rooms/states', { token: playerToken });
  const playerCharacter = playerRoom.body.characters.find((character) => character.id === characterId);
  assert.deepEqual(playerCharacter.states, ['ralenti', 'enrage'], 'états visibles par le joueur');

  // Le propriétaire retire un état posé par le MJ : pas de règle de droit spécifique,
  // le droit d'éditer la fiche suffit.
  const playerPatch = await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { states: ['enrage'] } });
  assert.equal(playerPatch.status, 200);
  assert.deepEqual(playerPatch.body.states, ['enrage'], 'le joueur retire l’état posé par l’admin');

  // Un patch de valeurs seul ne touche pas aux états.
  await api(port, `/api/rooms/states/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { dex: 10 } } });
  const adminAfterValues = await api(port, '/api/rooms/states', { token: adminToken });
  assert.deepEqual(adminAfterValues.body.characters.find((character) => character.id === characterId).states, ['enrage']);

  // Le WebSocket applique le même chemin de validation.
  playerSocket = (await connect(port, 'states', playerToken, 'Léa')).ws;
  adminSocket = (await connect(port, 'states', adminToken, 'Chef')).ws;
  const seenByAdmin = nextMessage(adminSocket, (message) => message.type === 'state'
    && JSON.stringify(message.state.characters.find((character) => character.id === characterId)?.states) === JSON.stringify(['traumatise']),
  'Modification WebSocket des états non reçue par le MJ');
  playerSocket.send(JSON.stringify({ type: 'character:update', id: characterId, patch: { states: ['traumatise'] } }));
  await seenByAdmin;
  const unknownError = nextMessage(playerSocket, (message) => message.type === 'error' && /état inconnu/.test(message.error), 'Refus WebSocket d’un état inconnu non reçu');
  playerSocket.send(JSON.stringify({ type: 'character:update', id: characterId, patch: { states: ['inconnu'] } }));
  await unknownError;

  // Migration : la mise à jour du template retire les états devenus inconnus.
  const reducedTemplate = { ...template, states: template.states.filter((state) => state.id !== 'traumatise') };
  const updatedTemplate = await api(port, `/api/admin/templates/${templateId}`, { method: 'PUT', token: adminToken, body: { name: 'Fabula États', schema: reducedTemplate } });
  assert.equal(updatedTemplate.status, 200);
  const afterMigration = await api(port, '/api/rooms/states', { token: adminToken });
  const migrated = afterMigration.body.characters.find((character) => character.id === characterId);
  assert.deepEqual(migrated.states, [], 'états retirés du template retirés de la fiche');
  assert.equal(migrated.sheet.states.some((state) => state.id === 'traumatise'), false);

  // Persistance sur disque.
  await sleep(250);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'states.json'), 'utf8'));
  assert.deepEqual(saved.characters.find((character) => character.id === characterId).states, []);
});
