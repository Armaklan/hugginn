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

const QIN_SYSTEM = {
  id: 'dQin',
  label: 'Qin — Yin/Yang',
  dice: [
    { role: 'yin', count: 1, sides: 10, min: 0, color: '#000000', label: 'Yin' },
    { role: 'yang', count: 1, sides: 10, min: 0, color: '#ffffff', label: 'Yang' },
  ],
  result: 'abs(yin - yang)',
  flags: [
    { id: 'critique', label: 'Réussite critique', when: '(yin == yang) * (yin > 0)' },
    { id: 'maladresse', label: 'Échec critique', when: '(yin == yang) * (yin == 0)' },
  ],
};

test('routes systèmes de dés : droits MJ, jets REST/WebSocket, couleurs et templates', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-dice-routes-'));
  const port = 46000 + Math.floor(Math.random() * 1000);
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
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Alice', login: 'alice', password: 'mot-de-passe-alice' } });
  assert.equal(created.status, 201);
  const playerId = created.body.user.id;
  const members = await api(port, '/api/admin/campaigns/aldor/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, playerId] } });
  assert.equal(members.status, 200);
  const playerToken = await login(port, 'alice', 'mot-de-passe-alice');

  adminSocket = await connect(port, 'aldor', adminToken, 'Chef');
  playerSocket = await connect(port, 'aldor', playerToken, 'Alice');
  assert.deepEqual(adminSocket.initial.state.diceSystems, [], 'aucun système au départ');

  // Un joueur ne peut pas gérer les systèmes de dés.
  assert.equal((await api(port, '/api/rooms/aldor/dice-systems', { method: 'PUT', token: playerToken, body: { systems: [QIN_SYSTEM] } })).status, 403);

  // Le MJ ajoute le système Qin : diffusé à toute la campagne.
  const playerSeesQin = nextState(playerSocket.ws, (state) => state.diceSystems.some((s) => s.id === 'dQin'));
  const put = await api(port, '/api/rooms/aldor/dice-systems', { method: 'PUT', token: adminToken, body: { systems: [QIN_SYSTEM] } });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.map((s) => [s.id, s.source]), [['dQin', 'manual']]);
  assert.ok((await playerSeesQin).diceSystems.some((s) => s.id === 'dQin' && s.source === 'manual'));

  // Validation serveur : référence inconnue refusée.
  const invalid = await api(port, '/api/rooms/aldor/dice-systems', { method: 'PUT', token: adminToken, body: { systems: [{ ...QIN_SYSTEM, result: 'inconnue' }] } });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /référence/);

  // Un joueur lance dQin par REST : Faces 0..9, différence absolue, couleurs.
  const roll = await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: 'dQin', author: 'Alice' } });
  assert.equal(roll.status, 201, JSON.stringify(roll.body));
  const stored = roll.body;
  assert.equal(stored.system, 'dQin');
  assert.equal(stored.results.length, 2);
  assert.ok(stored.results.every((value) => value >= 0 && value <= 9), 'faces 0..9, le 0 vaut 0');
  assert.equal(stored.total, Math.abs(stored.results[0] - stored.results[1]));
  assert.deepEqual(stored.groups.map((g) => [g.role, g.zeroBased, g.color]), [['yin', true, '#000000'], ['yang', true, '#ffffff']]);
  const expectedFlags = [];
  if (stored.results[0] === stored.results[1] && stored.results[0] > 0) expectedFlags.push('critique');
  if (stored.results[0] === stored.results[1] && stored.results[0] === 0) expectedFlags.push('maladresse');
  assert.deepEqual((stored.flags || []).map((f) => f.id).filter((id) => ['critique', 'maladresse'].includes(id)).sort(), expectedFlags.sort());

  // Modificateurs multiples (cas des expressions de fiches résolues).
  const withMods = await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: 'dQin+2+1', author: 'Alice' } });
  assert.equal(withMods.status, 201);
  assert.equal(withMods.body.modifier, 3);
  assert.equal(withMods.body.total, Math.abs(withMods.body.results[0] - withMods.body.results[1]) + 3);

  // Jet WebSocket avec le système : diffusé dans l'état.
  const adminSeesRoll = nextState(adminSocket.ws, (state) => state.rolls.some((r) => r.system === 'dQin' && r.modifier === 2));
  adminSocket.ws.send(JSON.stringify({ type: 'roll', formula: 'dQin+2' }));
  const rollState = await adminSeesRoll;
  const wsRoll = rollState.rolls.find((r) => r.system === 'dQin' && r.modifier === 2);
  assert.equal(wsRoll.total, Math.abs(wsRoll.results[0] - wsRoll.results[1]) + 2);

  // Couleurs imposées dans une formule classique.
  const colored = await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: '1d10#FF0000+1d10#000000', author: 'Alice' } });
  assert.equal(colored.status, 201);
  assert.equal(colored.body.formula, '1d10#ff0000+1d10#000000');
  assert.deepEqual(colored.body.groups.map((g) => g.color), ['#ff0000', '#000000']);

  // Jeton inconnu : erreur explicite.
  const unknown = await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: 'dInconnu', author: 'Alice' } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /Système de dés « dInconnu » inconnu/);

  // --- Template déclarant un système : ajout/retrait automatiques -----------
  const templateSchema = {
    format: 'hugginn.character-sheet',
    version: 1,
    id: 'qin-routes',
    name: 'Qin Routes',
    sections: [{ id: 'main', title: 'Personnage', elements: [{ id: 'name', label: 'Nom', type: 'text', default: '' }] }],
    diceSystems: [{ ...QIN_SYSTEM, id: 'dTemplate' }],
  };
  const template = await api(port, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Qin Routes', schema: templateSchema } });
  assert.equal(template.status, 201);
  assert.equal(template.body.schema.diceSystems[0].id, 'dTemplate', 'diceSystems conservés à l’import');

  const playerSeesTemplate = nextState(playerSocket.ws, (state) => state.diceSystems.some((s) => s.id === 'dTemplate'));
  const assoc = await api(port, '/api/rooms/aldor/templates', { method: 'PUT', token: adminToken, body: { templateIds: [template.body.id] } });
  assert.equal(assoc.status, 200);
  const assocState = await playerSeesTemplate;
  const contributed = assocState.diceSystems.find((s) => s.id === 'dTemplate');
  assert.equal(contributed.source, 'template');
  assert.equal(contributed.sourceTemplateId, template.body.id);

  // Le système du template roule, et une collision manuelle est refusée.
  assert.equal((await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: 'dTemplate', author: 'Alice' } })).status, 201);
  const collision = await api(port, '/api/rooms/aldor/dice-systems', { method: 'PUT', token: adminToken, body: { systems: [{ ...QIN_SYSTEM, id: 'dTemplate' }] } });
  assert.equal(collision.status, 400);
  assert.match(collision.body.error, /déjà utilisé par un template/);

  // Retrait du template : son système disparaît (diffusé), le manuel reste.
  const playerSeesRemoval = nextState(playerSocket.ws, (state) => !state.diceSystems.some((s) => s.id === 'dTemplate'));
  await api(port, '/api/rooms/aldor/templates', { method: 'PUT', token: adminToken, body: { templateIds: [] } });
  const removedState = await playerSeesRemoval;
  assert.deepEqual(removedState.diceSystems.map((s) => s.id), ['dQin']);
  assert.equal((await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: 'dTemplate', author: 'Alice' } })).status, 400);
  // Le système manuel roule toujours.
  assert.equal((await api(port, '/api/rooms/aldor/rolls', { method: 'POST', token: playerToken, body: { formula: 'dQin', author: 'Alice' } })).status, 201);
});
