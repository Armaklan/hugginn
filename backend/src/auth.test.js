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

const validTemplateSchema = {
  format: 'hugginn.character-sheet',
  version: 1,
  id: 'dnd-5e',
  name: 'D&D 5e',
  sections: [{
    id: 'main', title: 'Personnage', columns: 2,
    elements: [
      { id: 'name', label: 'Nom', type: 'text', default: 'Aventurier' },
      { id: 'FOR', label: 'Force', type: 'number', default: 10, min: 1, max: 30 },
    ],
  }],
};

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
  assert.deepEqual(campaign.body.templateIds, []);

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
  const invalidTemplate = await api(port, '/api/admin/templates', {
    method: 'POST', token: adminToken,
    body: { name: 'Invalide', schema: { stats: ['FOR', 'DEX', 'CON'], hp: true } },
  });
  assert.equal(invalidTemplate.status, 400);
  const template = await api(port, '/api/admin/templates', {
    method: 'POST', token: adminToken,
    body: { name: 'D&D 5e', schema: validTemplateSchema },
  });
  assert.equal(template.status, 201);
  assert.equal(template.body.schema.format, 'hugginn.character-sheet');
  const templates = await api(port, '/api/admin/templates', { token: adminToken });
  assert.equal(templates.body.length, 1);
  assert.equal(templates.body[0].name, 'D&D 5e');
  assert.equal(templates.body[0].schemaId, 'dnd-5e');
  assert.equal(templates.body[0].valid, true);
  assert.equal(templates.body[0].schema, undefined);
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

test('setUserDiceColor : validation, minuscules, persistance et erreurs', { timeout: 20000 }, async (t) => {
  // Import direct du module dans un DATA_DIR temporaire isolé (le fichier ne
  // charge auth.js qu'ici, via import dynamique après avoir posé l'env).
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-dice-color-'));
  const previousDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = directory;
  const auth = await import('./auth.js');
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  t.after(() => {
    auth.flushAuth();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // --- isValidDiceColor : format #rrggbb strict ---
  assert.equal(auth.isValidDiceColor('#a1b2c3'), true);
  assert.equal(auth.isValidDiceColor('#A1B2C3'), true);
  assert.equal(auth.isValidDiceColor('a1b2c3'), false);
  assert.equal(auth.isValidDiceColor('#a1b2c'), false);
  assert.equal(auth.isValidDiceColor('#a1b2c34'), false);
  assert.equal(auth.isValidDiceColor('#a1b2cg'), false);
  assert.equal(auth.isValidDiceColor(123456), false);
  assert.equal(auth.isValidDiceColor(null), false);
  assert.equal(auth.isValidDiceColor(undefined), false);

  // --- Mise à jour valide : retournée en minuscules, sans passwordHash ---
  const { user } = auth.createUser({ displayName: 'Léa Dés', password: 'mot-de-passe-test' });
  const updated = auth.setUserDiceColor(user.id, '#A1B2C3');
  assert.equal(updated.id, user.id);
  assert.equal(updated.diceColor, '#a1b2c3');
  assert.equal(updated.passwordHash, undefined);
  assert.equal(updated.login, user.login);

  // Persistance réelle dans auth.json.
  auth.flushAuth();
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'auth.json'), 'utf8'));
  assert.equal(saved.users.find((u) => u.id === user.id).diceColor, '#a1b2c3');

  // --- Couleur invalide : erreur 400, aucune modification ---
  for (const bad of ['rouge', '#12345', '#1234567', '', undefined, 42]) {
    assert.throws(
      () => auth.setUserDiceColor(user.id, bad),
      (error) => {
        assert.equal(error.status, 400);
        assert.match(error.message, /Couleur de dés invalide \(format #rrggbb attendu\)/);
        return true;
      },
    );
  }
  assert.equal(auth.listUsers().find((u) => u.id === user.id).diceColor, '#a1b2c3');

  // --- Utilisateur inconnu : erreur 404 ---
  assert.throws(
    () => auth.setUserDiceColor('utilisateur-inconnu', '#123456'),
    (error) => {
      assert.equal(error.status, 404);
      assert.equal(error.message, 'Utilisateur introuvable');
      return true;
    },
  );
});

test('couleur de dés via la route de repli PATCH /api/auth/me/dice-color', { timeout: 20000 }, async (t) => {
  const { port, directory } = await startServer(t);
  const adminLogin = await login(port, 'chef', 'secret-admin');
  const adminToken = adminLogin.body.token;
  const adminId = adminLogin.body.user.id;

  // Sans session : refusé.
  assert.equal((await api(port, '/api/auth/me/dice-color', { method: 'PATCH', body: { color: '#123456' } })).status, 401);

  // Couleur valide : retournée en minuscules, puis relue via /api/auth/me.
  const updated = await api(port, '/api/auth/me/dice-color', { method: 'PATCH', token: adminToken, body: { color: '#A1B2C3' } });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.diceColor, '#a1b2c3');
  assert.equal(updated.body.user.passwordHash, undefined);
  const me = await api(port, '/api/auth/me', { token: adminToken });
  assert.equal(me.body.user.diceColor, '#a1b2c3');

  // Persistance disque (le serveur sauvegarde de façon différée).
  await sleep(250);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'auth.json'), 'utf8'));
  assert.equal(saved.users.find((u) => u.id === adminId).diceColor, '#a1b2c3');

  // Couleur invalide : 400 explicite, ancienne valeur conservée.
  const invalid = await api(port, '/api/auth/me/dice-color', { method: 'PATCH', token: adminToken, body: { color: 'rouge' } });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /Couleur de dés invalide \(format #rrggbb attendu\)/);
  assert.equal((await api(port, '/api/auth/me', { token: adminToken })).body.user.diceColor, '#a1b2c3');
});

test('projection isGm : le listing de campagnes indique celles dont on est le MJ', { timeout: 20000 }, async (t) => {
  const { port } = await startServer(t);

  const adminLogin = await login(port, 'chef', 'secret-admin');
  const adminToken = adminLogin.body.token;
  const adminId = adminLogin.body.user.id;

  // Deux joueuses : Léa sera MJ de « dragon », Max simple membre.
  const lea = (await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Léa MJ' } })).body;
  const max = (await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Max Joueur' } })).body;

  // Campagne avec un MJ assigné : Léa est MJ sans être membre (l'affectation
  // MJ suffit à y donner accès), Max et l'admin sont membres.
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'dragon', name: 'La Forge du Dragon' } });
  assert.equal((await api(port, '/api/admin/campaigns/dragon/gm', { method: 'PUT', token: adminToken, body: { gmId: lea.user.id } })).status, 200);
  await api(port, '/api/admin/campaigns/dragon/members', { method: 'PUT', token: adminToken, body: { userIds: [max.user.id, adminId] } });

  // Campagne sans MJ assigné : l'admin membre conserve les droits MJ par
  // rétrocompatibilité, Max reste simple joueur.
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'sans-mj', name: 'Sans MJ' } });
  await api(port, '/api/admin/campaigns/sans-mj/members', { method: 'PUT', token: adminToken, body: { userIds: [max.user.id, adminId] } });

  // Connexions après le montage : les réponses de login portent déjà l'indicateur.
  const leaLogin = await login(port, lea.user.login, lea.generatedPassword);
  const maxLogin = await login(port, max.user.login, max.generatedPassword);
  const leaToken = leaLogin.body.token;
  const maxToken = maxLogin.body.token;

  const campainOf = (body, id) => body.campaigns.find((c) => c.id === id);

  // La réponse de login porte déjà l'indicateur.
  assert.equal(campainOf(leaLogin.body, 'dragon').isGm, true, 'le MJ assigné est MJ, même non membre');
  assert.equal(campainOf(maxLogin.body, 'dragon').isGm, false, 'un membre simple n\'est pas MJ');

  const leaMe = await api(port, '/api/auth/me', { token: leaToken });
  assert.equal(campainOf(leaMe.body, 'dragon').isGm, true);
  assert.equal(campainOf(leaMe.body, 'sans-mj'), undefined, 'Léa n\'a pas accès à l\'autre campagne');

  const maxMe = await api(port, '/api/auth/me', { token: maxToken });
  assert.equal(campainOf(maxMe.body, 'dragon').isGm, false);
  assert.equal(campainOf(maxMe.body, 'sans-mj').isGm, false, 'membre simple d\'une campagne sans MJ assigné');

  const adminMe = await api(port, '/api/auth/me', { token: adminToken });
  assert.equal(campainOf(adminMe.body, 'dragon').isGm, false, 'dans la campagne d\'un autre MJ, l\'admin est simple joueur');
  assert.equal(campainOf(adminMe.body, 'sans-mj').isGm, true, 'sans MJ assigné, l\'admin membre garde les droits MJ');
});
