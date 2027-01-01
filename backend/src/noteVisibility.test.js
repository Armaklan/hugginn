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

/** Ouvre le canal Yjs d'une note et raconte comment la connexion s'est terminée. */
function yjsAttempt(port, room, noteId, { token, key } = {}) {
  return new Promise((resolve) => {
    const params = `room=${room}${token ? `&token=${token}` : ''}${key ? `&key=${key}` : ''}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/yjs/${noteId}?${params}`);
    const done = (result) => resolve({ ws, result });
    ws.on('open', () => done('open'));
    ws.on('unexpected-response', (request, response) => done(`http-${response.statusCode}`));
    ws.on('error', () => done('error'));
  });
}

async function setupCampaign(t, prefix) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `hugginn-${prefix}-`));
  const port = 42000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'secret', API_KEY: 'external-secret' },
    stdio: 'ignore',
  });
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) { try { ws.close(); } catch {} }
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);

  const adminToken = await login(port, 'admin', 'secret');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  const players = [];
  for (const name of ['Alice', 'Bob']) {
    const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: name } });
    const token = await login(port, created.body.user.login, created.body.generatedPassword);
    players.push({ id: created.body.user.id, token, name });
  }
  const room = `${prefix}test`;
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: room, name: 'Campagne Journaux' } });
  await api(port, '/api/admin/campaigns/' + room + '/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, ...players.map((p) => p.id)] } });
  return { port, room, adminToken, adminId, players, sockets };
}

test('visibilité des journals : projections REST, permissions et canal Yjs', { timeout: 30000 }, async (t) => {
  const { port, room, adminToken, players, sockets } = await setupCampaign(t, 'notevis');
  const [alice, bob] = players;

  // Note publique (comportement historique) et note privée pour Alice seule.
  const publicNote = await api(port, `/api/rooms/${room}/notes`, { method: 'POST', token: adminToken, body: { title: 'Public', content: 'pour tous' } });
  assert.equal(publicNote.status, 201);
  assert.equal(publicNote.body.visibility, 'public');
  const privateNote = await api(port, `/api/rooms/${room}/notes`, {
    method: 'POST', token: adminToken,
    body: { title: 'Secret', content: 'pour Alice', visibility: 'private', allowedUserIds: [alice.id] },
  });
  assert.equal(privateNote.status, 201);
  assert.equal(privateNote.body.visibility, 'private');
  assert.deepEqual(privateNote.body.allowedUserIds, [alice.id]);
  assert.equal(privateNote.body.yjsState, undefined);
  const privateId = privateNote.body.id;

  // Projections de salle filtrées par lecteur.
  const gmView = await api(port, `/api/rooms/${room}`, { token: adminToken });
  assert.deepEqual(gmView.body.notes.map((note) => note.id).sort(), [privateId, publicNote.body.id].sort());
  assert.deepEqual(gmView.body.notes.find((note) => note.id === privateId).allowedUserIds, [alice.id]);

  const aliceView = await api(port, `/api/rooms/${room}`, { token: alice.token });
  assert.deepEqual(aliceView.body.notes.map((note) => note.id).sort(), [privateId, publicNote.body.id].sort());
  assert.equal(aliceView.body.notes.find((note) => note.id === privateId).allowedUserIds, undefined, 'liste réservée au MJ');

  const bobView = await api(port, `/api/rooms/${room}`, { token: bob.token });
  assert.deepEqual(bobView.body.notes.map((note) => note.id), [publicNote.body.id], 'Bob ne voit pas le journal privé');

  const externalView = await api(port, `/api/rooms/${room}`, { apiKey: 'external-secret' });
  assert.deepEqual(externalView.body.notes.map((note) => note.id), [publicNote.body.id], 'clé API : public seulement');

  // Écriture : Bob ne peut ni modifier ni supprimer le journal privé (404 qui
  // ne révèle pas son existence) ; Alice, autorisée, le peut.
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: bob.token, body: { title: 'Pirate', content: 'x' } })).status, 404);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'DELETE', token: bob.token })).status, 404);
  const alicePatch = await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: alice.token, body: { title: 'Secret', content: 'modifié par Alice' } });
  assert.equal(alicePatch.status, 200);
  assert.equal(alicePatch.body.content, 'modifié par Alice');
  assert.equal(alicePatch.body.allowedUserIds, undefined);

  // La visibilité est réservée au MJ, et validée côté serveur.
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: alice.token, body: { title: 'Secret', content: 'c', visibility: 'public' } })).status, 403);
  assert.equal((await api(port, `/api/rooms/${room}/notes`, { method: 'POST', token: bob.token, body: { title: 'x', content: 'y', visibility: 'private' } })).status, 403);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: adminToken, body: { visibility: 'banana' } })).status, 400);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: adminToken, body: { allowedUserIds: 'pas-un-tableau' } })).status, 400);
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: adminToken, body: { allowedUserIds: ['inconnu'] } })).status, 400);

  // Canal Yjs : réservé au MJ et aux joueurs autorisés.
  const bobYjs = await yjsAttempt(port, room, privateId, { token: bob.token });
  assert.notEqual(bobYjs.result, 'open', 'Bob ne peut pas ouvrir le canal Yjs du journal privé');
  try { bobYjs.ws.close(); } catch {}
  const externalYjs = await yjsAttempt(port, room, privateId, { key: 'external-secret' });
  assert.notEqual(externalYjs.result, 'open', 'la clé API ne donne pas accès au privé');
  try { externalYjs.ws.close(); } catch {}

  const aliceYjs = await yjsAttempt(port, room, privateId, { token: alice.token });
  assert.equal(aliceYjs.result, 'open');
  sockets.push(aliceYjs.ws);

  // Le MJ retire Alice de la liste : sa connexion Yjs est fermée (4403) et ses
  // écritures sont désormais refusées.
  const closedCode = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 4000);
    aliceYjs.ws.on('close', (code) => { clearTimeout(timer); resolve(code); });
  });
  const revoke = await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: adminToken, body: { allowedUserIds: [] } });
  assert.equal(revoke.status, 200);
  assert.equal(await closedCode, 4403, 'connexion Yjs révoquée à la perte d’accès');
  assert.equal((await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: alice.token, body: { title: 'Secret', content: 'encore' } })).status, 404);
  const aliceAfter = await api(port, `/api/rooms/${room}`, { token: alice.token });
  assert.deepEqual(aliceAfter.body.notes.map((note) => note.id), [publicNote.body.id]);

  // Retour au public : tout le monde retrouve le journal.
  const backToPublic = await api(port, `/api/rooms/${room}/notes/${privateId}`, { method: 'PATCH', token: adminToken, body: { visibility: 'public' } });
  assert.equal(backToPublic.status, 200);
  const bobAfter = await api(port, `/api/rooms/${room}`, { token: bob.token });
  assert.deepEqual(bobAfter.body.notes.map((note) => note.id).sort(), [privateId, publicNote.body.id].sort());

  // Régression : une note publique reste modifiable par n'importe quel membre.
  assert.equal((await api(port, `/api/rooms/${room}/notes/${publicNote.body.id}`, { method: 'PATCH', token: bob.token, body: { title: 'Public', content: 'par Bob' } })).status, 200);
});

test('visibilité des journals en temps réel : diffusions filtrées et messages WS', { timeout: 30000 }, async (t) => {
  const { port, room, adminToken, players, sockets } = await setupCampaign(t, 'notews');
  const [alice, bob] = players;

  const adminConnection = await connect(port, room, 'Admin', adminToken);
  const aliceConnection = await connect(port, room, 'Alice', alice.token);
  const bobConnection = await connect(port, room, 'Bob', bob.token);
  sockets.push(adminConnection.ws, aliceConnection.ws, bobConnection.ws);

  // Le MJ crée un journal privé pour Alice : les diffusions sont filtrées.
  // (Entre la connexion et ce POST, aucune autre mutation n'a lieu : le
  // prochain état reçu par chaque client est la diffusion de cette création.)
  const aliceSees = nextState(aliceConnection.ws, (state) => state.notes.some((note) => note.title === 'Secret WS'));
  const bobNextState = nextState(bobConnection.ws);
  const created = await api(port, `/api/rooms/${room}/notes`, {
    method: 'POST', token: adminToken,
    body: { title: 'Secret WS', content: 'privé', visibility: 'private', allowedUserIds: [alice.id] },
  });
  assert.equal(created.status, 201);
  const noteId = created.body.id;
  await aliceSees;
  const bobState = await bobNextState;
  assert.ok(!bobState.notes.some((note) => note.id === noteId), 'la diffusion de Bob exclut le journal privé');

  // Bob ne peut pas écrire dans le journal privé via le WebSocket.
  const bobError = nextMessage(bobConnection.ws, 'error');
  bobConnection.ws.send(JSON.stringify({ type: 'note:upsert', note: { id: noteId, title: 'Pirate', content: 'x' } }));
  assert.match((await bobError).error, /Note introuvable/);
  const bobDeleteError = nextMessage(bobConnection.ws, 'error');
  bobConnection.ws.send(JSON.stringify({ type: 'note:delete', id: noteId }));
  assert.match((await bobDeleteError).error, /Note introuvable/);

  // Alice, autorisée, modifie le journal via le WebSocket.
  const aliceUpdated = nextState(aliceConnection.ws, (state) => state.notes.some((note) => note.id === noteId && note.content === 'par Alice'));
  aliceConnection.ws.send(JSON.stringify({ type: 'note:upsert', note: { id: noteId, title: 'Secret WS', content: 'par Alice' } }));
  await aliceUpdated;

  // Un non-MJ ne peut pas changer la visibilité via le WebSocket.
  const aliceForbidden = nextMessage(aliceConnection.ws, 'error');
  aliceConnection.ws.send(JSON.stringify({ type: 'note:upsert', note: { id: noteId, title: 'Secret WS', content: 'par Alice', visibility: 'public' } }));
  assert.match((await aliceForbidden).error, /Maître du jeu/);

  // Le MJ passe le journal en privé pour Bob cette fois : Alice perd l'accès
  // dans sa prochaine diffusion, Bob le reçoit.
  const bobGets = nextState(bobConnection.ws, (state) => state.notes.some((note) => note.id === noteId));
  const aliceLoses = nextState(aliceConnection.ws, (state) => !state.notes.some((note) => note.id === noteId));
  adminConnection.ws.send(JSON.stringify({ type: 'note:upsert', note: { id: noteId, title: 'Secret WS', content: 'par Alice', visibility: 'private', allowedUserIds: [bob.id] } }));
  await bobGets;
  await aliceLoses;

  // Le MJ repasse le journal en public via le WebSocket : tout le monde le voit.
  const aliceGetsAgain = nextState(aliceConnection.ws, (state) => state.notes.some((note) => note.id === noteId));
  adminConnection.ws.send(JSON.stringify({ type: 'note:upsert', note: { id: noteId, title: 'Secret WS', content: 'par Alice', visibility: 'public' } }));
  await aliceGetsAgain;
});
