import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

async function startServer(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-auth-'));
  const port = 41000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  t.after(async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  return { port, directory };
}

async function api(port, path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function login(port, login, password) {
  return api(port, '/api/auth/login', { method: 'POST', body: { login, password } });
}

test('authentification et administration des campagnes', { timeout: 20000 }, async (t) => {
  const { port } = await startServer(t);

  // --- Login administrateur via les variables d'environnement ---
  const badLogin = await login(port, 'chef', 'incorrect');
  assert.equal(badLogin.status, 401);

  const adminLogin = await login(port, 'chef', 'secret-admin');
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.body.token;
  assert.equal(adminLogin.body.user.role, 'admin');
  assert.ok(adminToken);

  // Sans session, les salles et l'admin sont refusés.
  assert.equal((await api(port, '/api/rooms/aldor')).status, 401);
  assert.equal((await api(port, '/api/admin/overview')).status, 401);

  // --- L'admin crée une campagne et un utilisateur ---
  const campaign = await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'dragon', name: 'La Forge du Dragon' } });
  assert.equal(campaign.status, 201);
  assert.equal(campaign.body.name, 'La Forge du Dragon');

  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Léa Martin' } });
  assert.equal(created.status, 201);
  const player = created.body.user;
  const playerPassword = created.body.generatedPassword;
  assert.equal(player.login, 'lea-martin'); // login généré depuis le nom
  assert.ok(playerPassword);
  assert.equal(player.passwordHash, undefined); // jamais exposé

  // --- L'utilisateur se connecte avec son login généré ---
  const playerLogin = await login(port, 'lea-martin', playerPassword);
  assert.equal(playerLogin.status, 200);
  const playerToken = playerLogin.body.token;
  assert.equal(playerLogin.body.user.role, 'user');

  // L'utilisateur n'a accès à aucune campagne pour l'instant.
  assert.equal(playerLogin.body.campaigns.length, 0);
  assert.equal((await api(port, '/api/rooms/aldor', { token: playerToken })).status, 403);
  assert.equal((await api(port, '/api/rooms/dragon', { token: playerToken })).status, 403);

  // L'utilisateur ne peut pas accéder à l'interface d'administration.
  assert.equal((await api(port, '/api/admin/overview', { token: playerToken })).status, 403);
  assert.equal((await api(port, '/api/admin/users', { method: 'POST', token: playerToken, body: {} })).status, 403);

  // --- L'admin associe l'utilisateur à la campagne ---
  const members = await api(port, '/api/admin/campaigns/dragon/members', { method: 'PUT', token: adminToken, body: { userIds: [player.id] } });
  assert.equal(members.status, 200);
  assert.deepEqual(members.body.map((u) => u.id), [player.id]);

  // L'utilisateur voit désormais la campagne et peut y accéder.
  const me = await api(port, '/api/auth/me', { token: playerToken });
  assert.deepEqual(me.body.campaigns.map((c) => c.id), ['dragon']);
  const room = await api(port, '/api/rooms/dragon', { token: playerToken });
  assert.equal(room.status, 200);
  assert.equal(room.body.name, 'La Forge du Dragon');
  assert.equal(room.body.elements.length, 0); // salle vide, pas le seed de démo

  // Il n'a toujours pas accès aux autres campagnes.
  assert.equal((await api(port, '/api/rooms/aldor', { token: playerToken })).status, 403);

  // --- Login modifiable et réinitialisation de mot de passe ---
  const renamed = await api(port, `/api/admin/users/${player.id}`, { method: 'PATCH', token: adminToken, body: { login: 'lea.mj' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.user.login, 'lea.mj');
  const reset = await api(port, `/api/admin/users/${player.id}`, { method: 'PATCH', token: adminToken, body: { resetPassword: true } });
  assert.equal(reset.status, 200);
  const newPassword = reset.body.generatedPassword;
  assert.ok(newPassword);
  // L'ancienne session a été révoquée par la réinitialisation.
  assert.equal((await api(port, '/api/auth/me', { token: playerToken })).status, 401);
  assert.equal((await login(port, 'lea.mj', newPassword)).status, 200);
  assert.equal((await login(port, 'lea-martin', playerPassword)).status, 401);

  // --- Templates de feuilles de personnage ---
  const template = await api(port, '/api/admin/templates', {
    method: 'POST', token: adminToken,
    body: { name: 'D&D 5e', schema: { stats: ['FOR', 'DEX', 'CON'], hp: true } },
  });
  assert.equal(template.status, 201);
  const templates = await api(port, '/api/admin/templates', { token: adminToken });
  assert.equal(templates.body.length, 1);
  assert.equal(templates.body[0].name, 'D&D 5e');
  assert.equal((await api(port, `/api/admin/templates/${template.body.id}`, { method: 'DELETE', token: adminToken })).status, 200);

  // --- Déconnexion ---
  const adminMe = await api(port, '/api/auth/me', { token: adminToken });
  assert.equal(adminMe.status, 200);
  assert.equal((await api(port, '/api/auth/logout', { method: 'POST', token: adminToken })).status, 200);
  assert.equal((await api(port, '/api/auth/me', { token: adminToken })).status, 401);
});

test('WebSocket refuse les connexions sans jeton ou sans accès à la campagne', { timeout: 20000 }, async (t) => {
  const { port } = await startServer(t);
  const { default: WebSocket } = await import('ws');

  const adminToken = (await login(port, 'chef', 'secret-admin')).body.token;
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Bob' } });
  const playerToken = (await login(port, created.body.user.login, created.body.generatedPassword)).body.token;

  const tryConnect = (url) => new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.on('open', () => { ws.close(); resolve('open'); });
    ws.on('error', () => resolve('error'));
    ws.on('close', (code) => resolve(code));
  });

  // Sans jeton : refusé.
  assert.notEqual(await tryConnect(`ws://127.0.0.1:${port}/ws?room=aldor`), 'open');
  // Utilisateur sans accès à la campagne : refusé.
  assert.notEqual(await tryConnect(`ws://127.0.0.1:${port}/ws?room=aldor&token=${playerToken}`), 'open');
  // Admin : accepté.
  const adminWs = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=aldor&token=${adminToken}`);
    const timer = setTimeout(() => reject(new Error('init non reçu')), 4000);
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'init') { clearTimeout(timer); resolve(ws); }
    });
    ws.on('error', reject);
  });
  adminWs.close();
});
