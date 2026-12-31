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

/** Prochain message `state` (avec son `ack`) correspondant au prédicat. */
function nextState(ws, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error('État WebSocket non reçu')); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'state' && predicate(message.state)) {
        clearTimeout(timer); ws.off('message', handler); resolve(message);
      }
    }
    ws.on('message', handler);
  });
}

/** Prochain message `error`. */
function nextError(ws) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error('Erreur WebSocket non reçue')); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'error') { clearTimeout(timer); ws.off('message', handler); resolve(message); }
    }
    ws.on('message', handler);
  });
}

test('seq/ack : chaque client est accusé de SES mutations, les rejets ne sont pas acquittés', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-ack-'));
  const port = 49000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  let alice;
  let bob;
  t.after(async () => {
    alice?.ws.close(); bob?.ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const token = await login(port, 'chef', 'secret-admin');
  alice = await connect(port, 'ack-test', token, 'Alice');
  bob = await connect(port, 'ack-test', token, 'Bob');

  // Élément de travail créé par REST (handler enregistré AVANT l'appel :
  // la diffusion peut arriver avant la résolution du fetch).
  const seesCreate = nextState(alice.ws, (state) => state.elements.some((element) => element.id === 'ack-note'));
  const created = await api(port, '/api/rooms/ack-test/elements', {
    method: 'POST', token,
    body: { id: 'ack-note', type: 'note', x: 0, y: 0, width: 100, height: 80, rotation: 0, data: { text: 'cible' } },
  });
  assert.equal(created.status, 201);
  await seesCreate;

  // --- Alice patch avec seq=7 : son ack avance, celui de Bob reste à 0 ---
  const aliceSees = nextState(alice.ws, (state) => state.elements.find((element) => element.id === 'ack-note')?.x === 500);
  const bobSees = nextState(bob.ws, (state) => state.elements.find((element) => element.id === 'ack-note')?.x === 500);
  alice.ws.send(JSON.stringify({ type: 'elements:patch', patches: [{ id: 'ack-note', patch: { x: 500, y: 600 } }], seq: 7 }));
  const aliceState = await aliceSees;
  assert.equal(aliceState.ack, 7, 'alice est accusée de sa mutation seq=7');
  assert.equal(aliceState.state.elements.find((element) => element.id === 'ack-note').x, 500);
  const bobState = await bobSees;
  assert.equal(bobState.ack, 0, 'bob n’a rien envoyé : son ack reste à 0');
  assert.equal(bobState.state.elements.find((element) => element.id === 'ack-note').x, 500, 'bob voit quand même le changement');

  // --- Mutation sans seq : l'ack n'avance pas ---
  const aliceSees2 = nextState(alice.ws, (state) => state.elements.find((element) => element.id === 'ack-note')?.x === 700);
  alice.ws.send(JSON.stringify({ type: 'element:update', id: 'ack-note', patch: { x: 700 } }));
  assert.equal((await aliceSees2).ack, 7, 'sans seq, l’ack reste à 7');

  // --- Mutation rejetée (élément verrouillé) : erreur portant le seq, ack inchangé ---
  const seesLock = nextState(alice.ws, (state) => state.elements.find((element) => element.id === 'ack-note')?.locked === true);
  const locked = await api(port, '/api/rooms/ack-test/elements/ack-note', { method: 'PATCH', token, body: { locked: true } });
  assert.equal(locked.status, 200);
  await seesLock;

  const errorPromise = nextError(alice.ws);
  alice.ws.send(JSON.stringify({ type: 'elements:patch', patches: [{ id: 'ack-note', patch: { x: 900 } }], seq: 9 }));
  const error = await errorPromise;
  assert.equal(error.seq, 9, 'l’erreur porte le seq de la mutation fautive');
  assert.match(error.error, /verrouillé/);

  // Un état déclenché par Bob ensuite : l'ack d'Alice n'a pas avancé à 9.
  const aliceSeesBob = nextState(alice.ws, (state) => state.elements.find((element) => element.id === 'ack-note')?.y === 111);
  bob.ws.send(JSON.stringify({ type: 'element:update', id: 'ack-note', patch: { locked: false, y: 111 } }));
  const afterReject = await aliceSeesBob;
  assert.equal(afterReject.ack, 7, 'une mutation rejetée n’est jamais acquittée');
  assert.equal(afterReject.state.elements.find((element) => element.id === 'ack-note').x, 700, 'la position rejetée n’a pas été appliquée');

  // --- Après déblocage, une nouvelle mutation seq=10 est acquittée ---
  const aliceSees3 = nextState(alice.ws, (state) => state.elements.find((element) => element.id === 'ack-note')?.x === 1000);
  alice.ws.send(JSON.stringify({ type: 'element:update', id: 'ack-note', patch: { x: 1000 }, seq: 10 }));
  assert.equal((await aliceSees3).ack, 10);
});
