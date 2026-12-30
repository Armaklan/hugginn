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
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return;
    } catch { /* le serveur démarre */ }
    await sleep(100);
  }
  throw new Error('Le backend de test ne démarre pas');
}

function connect(port, name, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=integration&name=${encodeURIComponent(name)}&token=${token}`);
    const timer = setTimeout(() => reject(new Error('Connexion WebSocket trop longue')), 4000);
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'init') { clearTimeout(timer); resolve({ ws, initial: message }); }
    });
    ws.on('error', reject);
  });
}

async function login(port, login, password) {
  const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

function nextState(ws, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error('État WebSocket non reçu')); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'state' && predicate(message.state)) {
        clearTimeout(timer); ws.off('message', handler); resolve(message.state);
      }
    }
    ws.on('message', handler);
  });
}

test('deux joueurs recoivent les mutations REST et WebSocket, puis le JSON est écrit', { timeout: 15000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-realtime-'));
  const port = 39000 + Math.floor(Math.random() * 1000);
  let child = spawn(process.execPath, ['src/index.js'], { cwd: backendRoot, env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'mot-de-passe-test' }, stdio: 'ignore' });
  let alice;
  let bob;
  t.after(async () => {
    alice?.ws.close(); bob?.ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const token = await login(port, 'admin', 'mot-de-passe-test');
  alice = await connect(port, 'Alice', token);
  bob = await connect(port, 'Bob', token);
  assert.equal(alice.initial.state.id, 'integration');

  const bobSeesAdd = nextState(bob.ws, (state) => state.elements.some((element) => element.id === 'external-note'));
  const response = await fetch(`http://127.0.0.1:${port}/api/rooms/integration/elements`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ id: 'external-note', type: 'note', x: 40, y: 50, width: 200, height: 100, rotation: 0, data: { text: 'Depuis l’API' } }),
  });
  assert.equal(response.status, 201);
  const state = await bobSeesAdd;
  assert.equal(state.elements.find((element) => element.id === 'external-note').data.text, 'Depuis l’API');

  const bobSeesMove = nextState(bob.ws, (state) => {
    const item = state.elements.find((element) => element.id === 'external-note');
    return item?.x === 2000 && item.width === 320 && item.height === 180;
  });
  alice.ws.send(JSON.stringify({ type: 'element:update', id: 'external-note', patch: { x: 2000, y: -300, width: 320, height: 180 } }));
  const movedState = await bobSeesMove;
  assert.ok(movedState.board.bounds.maxX >= 2400);
  assert.ok(movedState.board.bounds.minY <= -380);
  await sleep(250);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'integration.json'), 'utf8'));
  const savedScene = saved.scenes.find((scene) => scene.id === saved.activeSceneId);
  const savedElement = savedScene.elements.find((element) => element.id === 'external-note');
  assert.equal(savedElement.x, 2000);
  assert.equal(savedElement.width, 320);
  assert.equal(savedElement.height, 180);
  assert.ok(savedScene.board.bounds.maxX >= 2400);
  assert.ok(savedScene.board.bounds.minY <= -380);
  assert.ok(saved.revision >= 3);

  const bobSeesEdit = nextState(bob.ws, (state) => {
    const item = state.elements.find((element) => element.id === 'external-note');
    return item?.data.text === 'Texte enregistré' && item.width === 420 && item.height === 240;
  });
  const editResponse = await fetch(`http://127.0.0.1:${port}/api/rooms/integration/elements/external-note`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ width: 420, height: 240, data: { text: 'Texte enregistré', color: '#123456' } }),
  });
  assert.equal(editResponse.status, 200);
  const confirmedElement = await editResponse.json();
  assert.equal(confirmedElement.data.text, 'Texte enregistré');
  assert.equal(confirmedElement.width, 420);
  await bobSeesEdit;
  await sleep(250);
  const editedSaved = JSON.parse(fs.readFileSync(path.join(directory, 'integration.json'), 'utf8'));
  const editedScene = editedSaved.scenes.find((scene) => scene.id === editedSaved.activeSceneId);
  const editedElement = editedScene.elements.find((element) => element.id === 'external-note');
  assert.equal(editedElement.data.text, 'Texte enregistré');
  assert.equal(editedElement.data.color, '#123456');
  assert.equal(editedElement.width, 420);
  assert.equal(editedElement.height, 240);
});
