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
  return { status: response.status, body: raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => ({})), headers: response.headers };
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

// Plus petit PNG valide (1×1 transparent).
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngDataUrl = `data:image/png;base64,${PNG_BASE64}`;
const pngBuffer = Buffer.from(PNG_BASE64, 'base64');

test('routes uploads : authentification, disque, jeton en query et diffusion allégée', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-upload-routes-'));
  const port = 48000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  let socket;
  t.after(async () => {
    socket?.ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const token = await login(port, 'chef', 'secret-admin');
  socket = await connect(port, 'aldor', token, 'Chef');

  // --- Authentification requise sur les deux routes ---
  assert.equal((await api(port, '/api/rooms/aldor/uploads', { method: 'POST', body: { name: 'x', dataUrl: pngDataUrl } })).status, 401);
  assert.equal((await api(port, '/api/rooms/aldor/uploads/00000000-0000-0000-0000-000000000000.png')).status, 401);

  // --- Upload : fichier sur disque + URL standard ---
  const upload = await api(port, '/api/rooms/aldor/uploads', { method: 'POST', token, body: { name: 'Donjon', dataUrl: pngDataUrl } });
  assert.equal(upload.status, 201);
  assert.match(upload.body.url, /^\/api\/rooms\/aldor\/uploads\/[a-z0-9-]{36}\.png$/);
  assert.equal(upload.body.mimeType, 'image/png');
  assert.equal(upload.body.size, pngBuffer.length);
  const fileName = upload.body.url.split('/').pop();
  assert.deepEqual(fs.readFileSync(path.join(directory, 'uploads', 'aldor', fileName)), pngBuffer, 'le binaire est sur disque');

  // Formats refusés.
  assert.equal((await api(port, '/api/rooms/aldor/uploads', { method: 'POST', token, body: { name: 'x', dataUrl: 'data:audio/mpeg;base64,QUJD' } })).status, 400);
  assert.equal((await api(port, '/api/rooms/aldor/uploads', { method: 'POST', token, body: { name: 'x', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' } })).status, 400);

  // --- Service du fichier : en-tête Authorization ou jeton en query (<img>) ---
  const byHeader = await api(port, upload.body.url, { token, raw: true });
  assert.equal(byHeader.status, 200);
  assert.equal(byHeader.headers.get('content-type'), 'image/png');
  assert.deepEqual(byHeader.body, pngBuffer);
  const byQuery = await api(port, `${upload.body.url}?token=${encodeURIComponent(token)}`, { raw: true });
  assert.equal(byQuery.status, 200, 'le jeton en query autentifie la balise <img>');
  assert.deepEqual(byQuery.body, pngBuffer);
  assert.equal((await api(port, `${upload.body.url}?token=jeton-invalide`, { raw: true })).status, 401);
  assert.equal((await api(port, '/api/rooms/aldor/uploads/../aldor.json?token=' + encodeURIComponent(token), { raw: true })).status, 404, 'traversée de répertoire refusée');

  // --- Élément créé avec l'URL : la diffusion WS ne transporte pas de data URL ---
  const seesImage = nextState(socket.ws, (state) => state.elements.some((element) => element.id === 'uploaded-image'));
  const created = await api(port, '/api/rooms/aldor/elements', {
    method: 'POST', token,
    body: { id: 'uploaded-image', type: 'image', x: 10, y: 10, width: 100, height: 100, rotation: 0, data: { image: upload.body.url, label: 'Donjon' } },
  });
  assert.equal(created.status, 201);
  const state = await seesImage;
  const element = state.elements.find((entry) => entry.id === 'uploaded-image');
  assert.equal(element.data.image, upload.body.url);
  assert.equal(JSON.stringify(state).includes('data:image'), false, 'aucune data URL image dans la diffusion');

  // --- Une data URL envoyée directement dans un élément est migrée côté serveur ---
  const seesLegacy = nextState(socket.ws, (st) => st.elements.some((entry) => entry.id === 'legacy-image'));
  await api(port, '/api/rooms/aldor/elements', {
    method: 'POST', token,
    body: { id: 'legacy-image', type: 'image', x: 20, y: 20, width: 100, height: 100, rotation: 0, data: { image: pngDataUrl, label: 'Legacy' } },
  });
  const legacyState = await seesLegacy;
  const legacy = legacyState.elements.find((entry) => entry.id === 'legacy-image');
  assert.match(legacy.data.image, /^\/api\/rooms\/aldor\/uploads\/[a-z0-9-]{36}\.png$/, 'la diffusion référence l’URL standard');
  assert.equal(JSON.stringify(legacyState).includes('data:image'), false);
  const migratedFile = await api(port, `${legacy.data.image}?token=${encodeURIComponent(token)}`, { raw: true });
  assert.equal(migratedFile.status, 200);
  assert.deepEqual(migratedFile.body, pngBuffer);

  // --- Le JSON persisté ne contient plus de data URL image ---
  await sleep(250);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'aldor.json'), 'utf8'));
  assert.equal(JSON.stringify(saved).includes('data:image'), false, 'le fichier de la salle est allégé');
});
