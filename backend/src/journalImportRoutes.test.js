import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import WebSocket from 'ws';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
  return {
    status: response.status,
    headers: response.headers,
    body: raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => ({})),
  };
}

async function login(port, loginName, password) {
  const result = await api(port, '/api/auth/login', { method: 'POST', body: { login: loginName, password } });
  assert.equal(result.status, 200);
  return result.body.token;
}

function connect(port, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=aldor&name=MJ&token=${encodeURIComponent(token)}`);
    const timer = setTimeout(() => reject(new Error('init WebSocket non reçu')), 4000);
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'init') { clearTimeout(timer); resolve(ws); }
    });
    ws.on('error', reject);
  });
}

function nextState(ws, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error('État importé non reçu')); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'state' && predicate(message.state)) {
        clearTimeout(timer); ws.off('message', handler); resolve(message.state);
      }
    }
    ws.on('message', handler);
  });
}

test('route import : authentification, Markdown membre, ZIP MJ, diffusion et image servie', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-journal-import-routes-'));
  const port = 53000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  let socket;
  t.after(async () => {
    socket?.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const adminToken = await login(port, 'chef', 'secret-admin');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Alice' } });
  const playerToken = await login(port, created.body.user.login, created.body.generatedPassword);
  await api(port, '/api/admin/campaigns/aldor/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, created.body.user.id] } });

  assert.equal((await api(port, '/api/rooms/aldor/notes/import', { method: 'POST', body: { name: 'x.md', content: 'x' } })).status, 401);
  const single = await api(port, '/api/rooms/aldor/notes/import', { method: 'POST', token: playerToken, body: { name: 'Alice.md', content: '# Journal d’Alice' } });
  assert.equal(single.status, 201);
  assert.equal(single.body.notes[0].title, 'Alice');
  assert.equal(single.body.folder, null);

  const archive = Buffer.from(zipSync({
    'one.md': strToU8('![pixel](images/pixel.png)'),
    'two.md': strToU8('Deux'),
    'images/pixel.png': Buffer.from(PNG_BASE64, 'base64'),
  }));
  const payload = { name: 'Archive.zip', dataUrl: `data:application/zip;base64,${archive.toString('base64')}` };
  assert.equal((await api(port, '/api/rooms/aldor/notes/import', { method: 'POST', token: playerToken, body: payload })).status, 403);

  socket = await connect(port, adminToken);
  const seesImport = nextState(socket, (state) => state.journalFolders.some((folder) => folder.name === 'Archive'));
  const imported = await api(port, '/api/rooms/aldor/notes/import', { method: 'POST', token: adminToken, body: payload });
  assert.equal(imported.status, 201);
  assert.equal(imported.body.notes.length, 2);
  assert.equal(imported.body.folder.name, 'Archive');
  assert.equal(imported.body.imageCount, 1);
  const state = await seesImport;
  assert.ok(state.notes.some((note) => note.id === imported.body.notes[0].id));
  assert.ok(state.journalFolders.some((folder) => folder.id === imported.body.folder.id));

  const imageUrl = imported.body.notes[0].content.match(/\(\/api\/[^)]+\)/)[0].slice(1, -1);
  const image = await api(port, `${imageUrl}?token=${encodeURIComponent(playerToken)}`, { raw: true });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(image.body, Buffer.from(PNG_BASE64, 'base64'));
  assert.equal((await api(port, imageUrl, { raw: true })).status, 401);

  const playerView = await api(port, '/api/rooms/aldor', { token: playerToken });
  assert.ok(playerView.body.notes.some((note) => note.id === imported.body.notes[0].id), 'les journals importés sont publics');
  assert.ok(playerView.body.journalFolders.some((folder) => folder.id === imported.body.folder.id));
  assert.equal((await api(port, '/api/rooms/aldor/notes/import', { method: 'POST', token: adminToken, body: { name: 'bad.zip', dataUrl: 'data:application/zip;base64,QUJD' } })).status, 400);
});
