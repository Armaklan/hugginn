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

async function api(port, route, { method = 'GET', token, body, raw = false } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: raw ? await response.arrayBuffer() : await response.json().catch(() => ({})), headers: response.headers };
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

function nextState(ws, predicate, description = 'État WebSocket non reçu') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error(description)); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'state' && predicate(message.state)) {
        clearTimeout(timer); ws.off('message', handler); resolve(message.state);
      }
    }
    ws.on('message', handler);
  });
}

test('routes musique : droits admin, diffusion WebSocket et streaming audio', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-music-routes-'));
  const port = 47000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  let adminSocket;
  let playerSocket;
  t.after(async () => {
    adminSocket?.ws.close(); playerSocket?.ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);

  const adminToken = await login(port, 'chef', 'secret-admin');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  // Un compte joueur associé à la campagne de démonstration « aldor ».
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Alice', login: 'alice', password: 'mot-de-passe-alice' } });
  assert.equal(created.status, 201);
  const playerId = created.body.user.id;
  const members = await api(port, '/api/admin/campaigns/aldor/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, playerId] } });
  assert.equal(members.status, 200);
  const playerToken = await login(port, 'alice', 'mot-de-passe-alice');

  adminSocket = await connect(port, 'aldor', adminToken, 'Chef');
  playerSocket = await connect(port, 'aldor', playerToken, 'Alice');
  assert.deepEqual(adminSocket.initial.state.musicTracks, []);
  assert.deepEqual(playerSocket.initial.state.musicPlayback, { trackId: null, playing: false, startedAt: null, startedBy: null });

  const dataUrl = 'data:audio/mpeg;base64,QUJDREVGRw==';
  // Un joueur ne peut ni ajouter, ni lancer la lecture, ni supprimer.
  assert.equal((await api(port, '/api/rooms/aldor/music', { method: 'POST', token: playerToken, body: { name: 'Interdite', dataUrl } })).status, 403);
  assert.equal((await api(port, '/api/rooms/aldor/music/playback', { method: 'PUT', token: playerToken, body: { trackId: 'x', playing: true } })).status, 403);

  // L'admin ajoute une piste : les deux clients reçoivent la diffusion, sans data URL.
  const playerSeesTrack = nextState(playerSocket.ws, (state) => state.musicTracks.length === 1);
  const added = await api(port, '/api/rooms/aldor/music', { method: 'POST', token: adminToken, body: { name: 'Ambiance crypte', dataUrl } });
  assert.equal(added.status, 201);
  assert.equal(added.body.name, 'Ambiance crypte');
  assert.equal(added.body.dataUrl, undefined);
  const trackId = added.body.id;
  const diffused = await playerSeesTrack;
  assert.equal(diffused.musicTracks[0].name, 'Ambiance crypte');
  assert.equal(diffused.musicTracks[0].dataUrl, undefined, 'la data URL ne fuit pas dans les diffusions');

  // Validation serveur : type non audio refusé.
  assert.equal((await api(port, '/api/rooms/aldor/music', { method: 'POST', token: adminToken, body: { name: 'Image', dataUrl: 'data:image/png;base64,QUJD' } })).status, 400);

  // Le joueur lit la bibliothèque et streame l'audio.
  const list = await api(port, '/api/rooms/aldor/music', { token: playerToken });
  assert.equal(list.status, 200);
  assert.equal(list.body.tracks.length, 1);
  const audio = await api(port, `/api/rooms/aldor/music/${trackId}/audio`, { token: playerToken, raw: true });
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
  assert.equal(Buffer.from(audio.body).toString('base64'), 'QUJDREVGRw==');

  // Lecture diffusée par WebSocket : le joueur reçoit le nouvel état.
  const playerSeesPlayback = nextState(playerSocket.ws, (state) => state.musicPlayback.playing === true);
  adminSocket.ws.send(JSON.stringify({ type: 'music:playback', trackId, playing: true }));
  const playbackState = await playerSeesPlayback;
  assert.equal(playbackState.musicPlayback.trackId, trackId);
  assert.equal(playbackState.musicPlayback.startedBy, 'Chef');

  // Un joueur ne peut pas diffuser via WebSocket non plus.
  playerSocket.ws.send(JSON.stringify({ type: 'music:playback', trackId, playing: false }));
  const errorMessage = await new Promise((resolve) => {
    playerSocket.ws.on('message', function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'error') { playerSocket.ws.off('message', handler); resolve(message); }
    });
  });
  assert.match(errorMessage.error, /Réservé au Maître du jeu/);

  // Arrêt via la route REST, puis renommage.
  const stopped = await api(port, '/api/rooms/aldor/music/playback', { method: 'PUT', token: adminToken, body: { playing: false } });
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.playing, false);
  const renamed = await api(port, `/api/rooms/aldor/music/${trackId}`, { method: 'PATCH', token: adminToken, body: { name: 'Theme des profondeurs' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, 'Theme des profondeurs');
  assert.equal((await api(port, `/api/rooms/aldor/music/${trackId}`, { method: 'PATCH', token: playerToken, body: { name: 'Pirate' } })).status, 403);

  // Suppression de la piste en cours de lecture : la diffusion s'arrête.
  await api(port, '/api/rooms/aldor/music/playback', { method: 'PUT', token: adminToken, body: { trackId, playing: true } });
  const playerSeesStop = nextState(playerSocket.ws, (state) => state.musicTracks.length === 0 && state.musicPlayback.playing === false);
  const deleted = await api(port, `/api/rooms/aldor/music/${trackId}`, { method: 'DELETE', token: adminToken });
  assert.equal(deleted.status, 200);
  await playerSeesStop;
  assert.equal((await api(port, `/api/rooms/aldor/music/${trackId}/audio`, { token: playerToken })).status, 404);
});
