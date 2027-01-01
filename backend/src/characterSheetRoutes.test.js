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

test('cycle de vie complet des fiches dynamiques, droits MJ, WebSocket et snapshot', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-sheet-routes-'));
  const port = 43000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  let playerSocket;
  let adminSocket;
  let otherSocket;
  t.after(async () => {
    playerSocket?.close(); adminSocket?.close(); otherSocket?.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const adminToken = await login(port, 'chef', 'secret-admin');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;
  assert.equal((await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'sheet', name: 'Campagne des feuilles' } })).status, 201);
  const createdUser = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Léa' } });
  const playerToken = await login(port, createdUser.body.user.login, createdUser.body.generatedPassword);
  const otherUser = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Bob' } });
  const otherToken = await login(port, otherUser.body.user.login, otherUser.body.generatedPassword);
  assert.equal((await api(port, '/api/admin/campaigns/sheet/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, createdUser.body.user.id, otherUser.body.user.id] } })).status, 200);

  const imported = await api(port, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Fabula Ultima', schema: example } });
  assert.equal(imported.status, 201);
  const templateId = imported.body.id;
  const otherImport = await api(port, '/api/admin/templates', {
    method: 'POST', token: adminToken,
    body: {
      name: 'Autre système',
      schema: {
        format: 'hugginn.character-sheet', version: 1, id: 'autre-systeme', name: 'Autre système',
        sections: [{ id: 'main', title: 'Principal', elements: [{ id: 'name', label: 'Nom', type: 'text', default: 'Aventurier' }] }],
      },
    },
  });
  assert.equal(otherImport.status, 201);
  const otherTemplateId = otherImport.body.id;

  // Un import global ne suffit pas : la campagne doit explicitement l'associer.
  const unassociated = await api(port, '/api/rooms/sheet/character-templates', { token: playerToken });
  assert.equal(unassociated.status, 200);
  assert.deepEqual(unassociated.body, []);
  assert.equal((await api(port, '/api/rooms/sheet/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Refusé' } })).status, 404);
  assert.equal((await api(port, '/api/admin/campaigns/sheet/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId, 'inconnu'] } })).status, 400);
  let campaign = await api(port, '/api/admin/campaigns', { token: adminToken });
  assert.deepEqual(campaign.body.find((entry) => entry.id === 'sheet').templateIds, []);

  const associated = await api(port, '/api/admin/campaigns/sheet/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } });
  assert.equal(associated.status, 200);
  assert.deepEqual(associated.body.templateIds, [templateId]);
  const playerTemplates = await api(port, '/api/rooms/sheet/character-templates', { token: playerToken });
  assert.equal(playerTemplates.status, 200);
  assert.deepEqual(playerTemplates.body.map((template) => template.id), [templateId]);
  assert.equal(playerTemplates.body[0].schema.sections.some((section) => section.id === 'mj'), false);
  assert.equal((await api(port, '/api/rooms/sheet/characters', { method: 'POST', token: playerToken, body: { templateId: otherTemplateId, name: 'Refusé' } })).status, 404);
  const adminTemplates = await api(port, '/api/rooms/sheet/character-templates', { token: adminToken });
  assert.equal(adminTemplates.body[0].schema.sections.some((section) => section.id === 'mj'), true);

  // Plusieurs templates restent distinguables et suivent l'ordre d'association.
  assert.equal((await api(port, '/api/admin/campaigns/sheet/templates', { method: 'PUT', token: adminToken, body: { templateIds: [otherTemplateId, templateId] } })).status, 200);
  const multipleTemplates = await api(port, '/api/rooms/sheet/character-templates', { token: playerToken });
  assert.deepEqual(multipleTemplates.body.map((template) => template.id), [otherTemplateId, templateId]);
  assert.equal((await api(port, '/api/admin/campaigns/sheet/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } })).status, 200);

  const created = await api(port, '/api/rooms/sheet/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Lyra' } });
  assert.equal(created.status, 201);
  const characterId = created.body.id;
  assert.equal(created.body.name, 'Lyra');
  assert.equal(created.body.ownerId, createdUser.body.user.id);
  assert.equal(created.body.canEdit, true);
  assert.equal(created.body.values.dex, 8);
  assert.equal(created.body.hp, 45);
  assert.equal(created.body.maxHp, 45);
  assert.equal(created.body.values.gm_notes, undefined);
  assert.equal(created.body.sheet.sections.some((section) => section.id === 'mj'), false);

  const adminRoom = await api(port, '/api/rooms/sheet', { token: adminToken });
  assert.equal(adminRoom.body.characters[0].values.gm_notes, '');
  assert.equal(adminRoom.body.characters[0].sheet.sections.some((section) => section.id === 'mj'), true);

  const adminCreated = await api(port, '/api/rooms/sheet/characters', { method: 'POST', token: adminToken, body: { templateId, name: 'PNJ admin' } });
  assert.equal(adminCreated.status, 201);
  assert.equal(adminCreated.body.ownerId, null);
  assert.equal(adminCreated.body.player, 'Non associé');
  assert.equal(adminCreated.body.canEdit, true);
  const adminCreatedId = adminCreated.body.id;
  assert.equal((await api(port, `/api/rooms/sheet/characters/${adminCreatedId}`, { method: 'PATCH', token: adminToken, body: { values: { dex: 10 } } })).status, 200);

  const forbidden = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { gm_notes: 'Pirate' } } });
  assert.equal(forbidden.status, 403);
  const updated = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { dex: 12, pui: 10 } } });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.values.dex, 12);
  assert.equal(updated.body.maxHp, 55);
  assert.equal(updated.body.hp, 45);
  assert.equal(updated.body.values.gm_notes, undefined);

  const gmUpdated = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: adminToken, body: { values: { gm_notes: 'Secret du MJ' } } });
  assert.equal(gmUpdated.status, 200);
  assert.equal(gmUpdated.body.values.gm_notes, 'Secret du MJ');
  const playerRoom = await api(port, '/api/rooms/sheet', { token: playerToken });
  assert.equal(JSON.stringify(playerRoom.body).includes('Secret du MJ'), false);

  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { dex: 7 } } })).status, 400);
  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { dex: '12' } } })).status, 400);
  const tableUpdate = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { classes: [{ classe_nom: 'Guerrier', classe_niveau: 3 }] } } });
  assert.equal(tableUpdate.status, 200);
  assert.deepEqual(tableUpdate.body.values.classes, [{ classe_nom: 'Guerrier', classe_niveau: 3 }]);

  playerSocket = (await connect(port, 'sheet', playerToken, 'Léa')).ws;
  adminSocket = (await connect(port, 'sheet', adminToken, 'Chef')).ws;
  const seenByAdmin = nextMessage(adminSocket, (message) => message.type === 'state' && message.state.characters.find((character) => character.id === characterId)?.values.dex === 10, 'Modification WebSocket non reçue par le MJ');
  playerSocket.send(JSON.stringify({ type: 'character:update', id: characterId, patch: { values: { dex: 10 } } }));
  await seenByAdmin;
  const hiddenError = nextMessage(playerSocket, (message) => message.type === 'error' && /réservées/.test(message.error), 'Refus WebSocket du champ MJ non reçu');
  playerSocket.send(JSON.stringify({ type: 'character:update', id: characterId, patch: { values: { gm_notes: 'Attaque' } } }));
  await hiddenError;
  const afterSocket = await api(port, '/api/rooms/sheet', { token: adminToken });
  const afterSocketCharacter = afterSocket.body.characters.find((character) => character.id === characterId);
  assert.equal(afterSocketCharacter.values.dex, 10);
  assert.equal(afterSocketCharacter.values.gm_notes, 'Secret du MJ');

  await sleep(250);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'sheet.json'), 'utf8'));
  const savedCharacter = saved.characters.find((character) => character.id === characterId);
  assert.equal(savedCharacter.values.dex, 10);
  assert.equal(savedCharacter.values.gm_notes, 'Secret du MJ');
  assert.equal(savedCharacter.sheet.format, 'hugginn.character-sheet');
  const savedAuth = JSON.parse(fs.readFileSync(path.join(directory, 'auth.json'), 'utf8'));
  assert.deepEqual(savedAuth.campaigns.find((entry) => entry.id === 'sheet').templateIds, [templateId]);

  // Retirer l'association empêche les nouvelles créations, pas la lecture des fiches existantes.
  assert.equal((await api(port, '/api/admin/campaigns/sheet/templates', { method: 'PUT', token: adminToken, body: { templateIds: [] } })).status, 200);
  assert.deepEqual((await api(port, '/api/rooms/sheet/character-templates', { token: playerToken })).body, []);
  assert.equal((await api(port, '/api/rooms/sheet/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Refusé' } })).status, 404);
  assert.equal((await api(port, '/api/rooms/sheet', { token: playerToken })).body.characters[0].sheet.id, 'fabula-ultima');
  assert.equal((await api(port, '/api/admin/campaigns/sheet/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } })).status, 200);

  assert.equal((await api(port, `/api/admin/templates/${templateId}`, { method: 'DELETE', token: adminToken })).status, 200);
  const afterDelete = await api(port, '/api/rooms/sheet', { token: playerToken });
  assert.equal(afterDelete.body.characters[0].sheet.id, 'fabula-ultima');
  assert.equal(afterDelete.body.characters[0].values.dex, 10);
  assert.equal((await api(port, '/api/rooms/sheet/characters', { method: 'POST', token: playerToken, body: { templateId, name: 'Autre' } })).status, 404);
  campaign = await api(port, '/api/admin/campaigns', { token: adminToken });
  assert.deepEqual(campaign.body.find((entry) => entry.id === 'sheet').templateIds, []);

  // Les droits de modification suivent le compte associé, pas seulement l'interface.
  let otherView = await api(port, '/api/rooms/sheet', { token: otherToken });
  let otherCharacter = otherView.body.characters.find((character) => character.id === characterId);
  assert.equal(otherCharacter.ownerId, createdUser.body.user.id);
  assert.equal(otherCharacter.canEdit, false);
  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: otherToken, body: { values: { dex: 9 } } })).status, 403);
  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}/owner`, { method: 'PATCH', token: otherToken, body: { ownerId: otherUser.body.user.id } })).status, 403);
  assert.equal((await api(port, '/api/rooms/sheet/members', { token: otherToken })).status, 403);
  const members = await api(port, '/api/rooms/sheet/members', { token: adminToken });
  assert.equal(members.status, 200);
  assert.deepEqual(members.body.map((user) => user.id).sort(), [adminId, createdUser.body.user.id, otherUser.body.user.id].sort());

  otherSocket = (await connect(port, 'sheet', otherToken, 'Bob')).ws;
  const ownerDenied = nextMessage(otherSocket, (message) => message.type === 'error' && /associés/.test(message.error), 'Refus WebSocket du non-propriétaire non reçu');
  otherSocket.send(JSON.stringify({ type: 'character:update', id: characterId, patch: { values: { dex: 9 } } }));
  await ownerDenied;
  otherSocket.close();
  otherSocket = null;

  // Un membre de campagne est associable avant même sa toute première connexion.
  const offlineUser = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Joueur hors ligne' } });
  assert.equal(offlineUser.status, 201);
  assert.equal((await api(port, '/api/admin/campaigns/sheet/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, createdUser.body.user.id, otherUser.body.user.id, offlineUser.body.user.id] } })).status, 200);
  const allMembers = await api(port, '/api/rooms/sheet/members', { token: adminToken });
  assert.equal(allMembers.status, 200);
  assert.ok(allMembers.body.some((user) => user.id === offlineUser.body.user.id));
  const offlineAssigned = await api(port, `/api/rooms/sheet/characters/${characterId}/owner`, { method: 'PATCH', token: adminToken, body: { ownerId: offlineUser.body.user.id } });
  assert.equal(offlineAssigned.status, 200);
  assert.equal(offlineAssigned.body.ownerId, offlineUser.body.user.id);
  assert.equal(offlineAssigned.body.player, 'Joueur hors ligne');
  await sleep(250);
  const persistedOffline = JSON.parse(fs.readFileSync(path.join(directory, 'sheet.json'), 'utf8'));
  assert.equal(persistedOffline.characters.find((character) => character.id === characterId).ownerId, offlineUser.body.user.id);
  // Première ouverture de session seulement après l'association : les droits sont déjà prêts.
  const offlineToken = await login(port, offlineUser.body.user.login, offlineUser.body.generatedPassword);
  const offlineView = await api(port, '/api/rooms/sheet', { token: offlineToken });
  assert.equal(offlineView.body.characters.find((character) => character.id === characterId).canEdit, true);
  const offlineUpdate = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: offlineToken, body: { values: { fabula: { current: 2 } } } });
  assert.equal(offlineUpdate.status, 200);
  assert.equal(offlineUpdate.body.values.fabula.current, 2);

  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}/owner`, { method: 'PATCH', token: adminToken, body: { ownerId: 'inconnu' } })).status, 400);
  const assigned = await api(port, `/api/rooms/sheet/characters/${characterId}/owner`, { method: 'PATCH', token: adminToken, body: { ownerId: otherUser.body.user.id } });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.body.ownerId, otherUser.body.user.id);
  assert.equal(assigned.body.player, 'Bob');
  otherView = await api(port, '/api/rooms/sheet', { token: otherToken });
  otherCharacter = otherView.body.characters.find((character) => character.id === characterId);
  assert.equal(otherCharacter.canEdit, true);
  const otherUpdate = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: otherToken, body: { values: { fabula: { current: 1 } } } });
  assert.equal(otherUpdate.status, 200);
  assert.equal(otherUpdate.body.values.fabula.current, 1);
  assert.equal(otherUpdate.body.canEdit, true);
  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { dex: 12 } } })).status, 403);

  const unassigned = await api(port, `/api/rooms/sheet/characters/${characterId}/owner`, { method: 'PATCH', token: adminToken, body: { ownerId: null } });
  assert.equal(unassigned.status, 200);
  assert.equal(unassigned.body.ownerId, null);
  assert.equal(unassigned.body.player, 'Non associé');
  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: otherToken, body: { values: { dex: 12 } } })).status, 403);
  const adminUpdate = await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: adminToken, body: { values: { dex: 12 } } });
  assert.equal(adminUpdate.status, 200);
  assert.equal(adminUpdate.body.canEdit, true);

  const reassigned = await api(port, `/api/rooms/sheet/characters/${characterId}/owner`, { method: 'PATCH', token: adminToken, body: { ownerId: createdUser.body.user.id } });
  assert.equal(reassigned.status, 200);
  assert.equal((await api(port, `/api/rooms/sheet/characters/${characterId}`, { method: 'PATCH', token: playerToken, body: { values: { dex: 10 } } })).status, 200);
});

test('mise à jour et lecture d\'un template par l\'administrateur', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-template-update-'));
  const port = 44000 + Math.floor(Math.random() * 1000);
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
  const adminToken = await login(port, 'chef', 'secret-admin');

  // Import initial.
  const imported = await api(port, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Fabula Ultima', schema: example } });
  assert.equal(imported.status, 201);
  const templateId = imported.body.id;

  // Lecture du schéma complet.
  const fetched = await api(port, `/api/admin/templates/${templateId}`, { token: adminToken });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.schema.id, 'fabula-ultima');
  const armesTable = fetched.body.schema.sections.find((section) => section.id === 'armes').elements[0];
  assert.equal(armesTable.roll.label, 'Attaque');

  // Mise à jour : changement de nom et de description.
  const updatedSchema = { ...example, description: 'Version 2 avec jets d\'armes.' };
  const updated = await api(port, `/api/admin/templates/${templateId}`, {
    method: 'PUT', token: adminToken,
    body: { name: 'Fabula Ultima v2', schema: updatedSchema },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.name, 'Fabula Ultima v2');
  assert.equal(updated.body.schema.description, 'Version 2 avec jets d\'armes.');
  assert.ok(updated.body.updatedAt);

  // La liste reflète la mise à jour.
  const list = await api(port, '/api/admin/templates', { token: adminToken });
  assert.equal(list.body.find((entry) => entry.id === templateId).name, 'Fabula Ultima v2');

  // Schéma invalide refusé.
  const invalid = await api(port, `/api/admin/templates/${templateId}`, {
    method: 'PUT', token: adminToken,
    body: { name: 'Invalide', schema: { ...example, format: 'autre' } },
  });
  assert.equal(invalid.status, 400);

  // Template inconnu : 404.
  assert.equal((await api(port, '/api/admin/templates/inconnu', { method: 'PUT', token: adminToken, body: { name: 'X', schema: example } })).status, 404);
  assert.equal((await api(port, '/api/admin/templates/inconnu', { token: adminToken })).status, 404);

  // Un non-admin ne peut ni lire ni mettre à jour.
  const user = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Léa' } });
  const userToken = await login(port, user.body.user.login, user.body.generatedPassword);
  assert.equal((await api(port, `/api/admin/templates/${templateId}`, { token: userToken })).status, 403);
  assert.equal((await api(port, `/api/admin/templates/${templateId}`, { method: 'PUT', token: userToken, body: { name: 'X', schema: example } })).status, 403);
});

test('un template stocké invalide reste lisible pour édition et corrigeable', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-template-invalid-'));
  const startServer = (port) => spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'chef', ADMIN_PASSWORD: 'secret-admin' },
    stdio: 'ignore',
  });
  const stopServer = async (child) => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
  };
  const children = [];
  t.after(async () => {
    for (const child of children) await stopServer(child);
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // Phase 1 : import d'un template valide, puis arrêt (flush sur SIGTERM).
  const port1 = 46000 + Math.floor(Math.random() * 1000);
  const first = startServer(port1);
  children.push(first);
  await waitForHealth(port1);
  const adminToken = await login(port1, 'chef', 'secret-admin');
  const imported = await api(port1, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Fabula Ultima', schema: example } });
  assert.equal(imported.status, 201);
  const templateId = imported.body.id;
  await stopServer(first);

  // Le schéma stocké devient invalide (reste d'un travail ultérieur : gmOnly sur un état).
  const authFile = path.join(directory, 'auth.json');
  const saved = JSON.parse(fs.readFileSync(authFile, 'utf8'));
  const stored = saved.templates.find((entry) => entry.id === templateId);
  stored.schema.states[0].gmOnly = false;
  fs.writeFileSync(authFile, JSON.stringify(saved, null, 2));

  // Phase 2 : redémarrage sur les mêmes données.
  const port2 = 47000 + Math.floor(Math.random() * 1000);
  const second = startServer(port2);
  children.push(second);
  await waitForHealth(port2);
  const token2 = await login(port2, 'chef', 'secret-admin');

  // La liste signale le template invalide.
  const list = await api(port2, '/api/admin/templates', { token: token2 });
  assert.equal(list.body.find((entry) => entry.id === templateId).valid, false);

  // La lecture pour édition ne bloque plus : schéma stocké brut + erreur de validation.
  const fetched = await api(port2, `/api/admin/templates/${templateId}`, { token: token2 });
  assert.equal(fetched.status, 200, 'un template invalide reste lisible pour être corrigé');
  assert.equal(fetched.body.valid, false);
  assert.match(fetched.body.validationError, /gmOnly/);
  assert.equal(fetched.body.schema.states[0].gmOnly, false, 'le schéma stocké est retourné tel quel');
  assert.equal(fetched.body.schema.id, 'fabula-ultima');

  // L'enregistrement reste strict : le schéma invalide est refusé.
  const stillInvalid = await api(port2, `/api/admin/templates/${templateId}`, {
    method: 'PUT', token: token2, body: { name: 'Fabula Ultima', schema: fetched.body.schema },
  });
  assert.equal(stillInvalid.status, 400);

  // Après correction (gmOnly retiré), l'enregistrement passe et la lecture redevient valide.
  const corrected = JSON.parse(JSON.stringify(fetched.body.schema));
  delete corrected.states[0].gmOnly;
  const fixed = await api(port2, `/api/admin/templates/${templateId}`, {
    method: 'PUT', token: token2, body: { name: 'Fabula Ultima', schema: corrected },
  });
  assert.equal(fixed.status, 200);
  const refetched = await api(port2, `/api/admin/templates/${templateId}`, { token: token2 });
  assert.equal(refetched.status, 200);
  assert.equal(refetched.body.valid, true);
  assert.equal(refetched.body.validationError, undefined);
  assert.equal(refetched.body.schema.id, 'fabula-ultima');

  // Template inconnu : toujours 404.
  assert.equal((await api(port2, '/api/admin/templates/inconnu', { token: token2 })).status, 404);
});

test('la mise à jour d\'un template migre les fiches existantes en conservant leurs valeurs compatibles', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-template-migrate-'));
  const port = 45000 + Math.floor(Math.random() * 1000);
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
  const adminToken = await login(port, 'chef', 'secret-admin');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;

  const v1 = {
    format: 'hugginn.character-sheet', version: 1, id: 'systeme', name: 'Système v1',
    summary: { name: 'name', level: 'niveau', hitPoints: 'pv' },
    sections: [{ id: 'main', title: 'Principal', elements: [
      { id: 'name', label: 'Nom', type: 'text', required: true, default: 'Aventurier' },
      { id: 'niveau', label: 'Niveau', type: 'number', min: 1, max: 20, default: 1 },
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 6, label: 'd6' }, { value: 8, label: 'd8' }, { value: 12, label: 'd12' }] },
      { id: 'pv', label: 'PV', type: 'resource', max: 30, starts: 'full' },
      { id: 'ancien', label: 'Ancien champ', type: 'text', default: 'x' },
    ] }],
  };
  const imported = await api(port, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Système', schema: v1 } });
  assert.equal(imported.status, 201);
  const templateId = imported.body.id;
  assert.equal((await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'testmig', name: 'Test migration' } })).status, 201);
  await api(port, '/api/admin/campaigns/testmig/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId] } });
  await api(port, '/api/admin/campaigns/testmig/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } });

  const created = await api(port, '/api/rooms/testmig/characters', { method: 'POST', token: adminToken, body: { templateId, name: 'Lyra' } });
  assert.equal(created.status, 201);
  const characterId = created.body.id;
  const patched = await api(port, `/api/rooms/testmig/characters/${characterId}`, {
    method: 'PATCH', token: adminToken,
    body: { values: { dex: 12, niveau: 3, ancien: 'donnee', pv: { current: 25 } } },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.values.dex, 12);

  // v2 : options de dex réduites, ancien champ retiré, nouveau champ ajouté, pv max 20.
  const v2 = {
    format: 'hugginn.character-sheet', version: 1, id: 'systeme', name: 'Système v2',
    summary: { name: 'name', level: 'niveau', hitPoints: 'pv' },
    sections: [{ id: 'main', title: 'Principal', elements: [
      { id: 'name', label: 'Nom', type: 'text', required: true, default: 'Aventurier' },
      { id: 'niveau', label: 'Niveau', type: 'number', min: 1, max: 20, default: 1 },
      { id: 'dex', label: 'DEX', type: 'select', default: 8, options: [{ value: 8, label: 'd8' }, { value: 10, label: 'd10' }] },
      { id: 'pv', label: 'PV', type: 'resource', max: 20, starts: 'full' },
      { id: 'nouveau', label: 'Nouveau champ', type: 'text', default: 'nouv' },
    ] }],
    actions: [{ id: 'test', label: 'Test DEX', expression: '1d{dex}' }],
  };
  const updated = await api(port, `/api/admin/templates/${templateId}`, {
    method: 'PUT', token: adminToken, body: { name: 'Système v2', schema: v2 },
  });
  assert.equal(updated.status, 200);

  // La simple lecture de la salle migre la fiche, sans édition préalable.
  const room = await api(port, '/api/rooms/testmig', { token: adminToken });
  assert.equal(room.status, 200);
  const character = room.body.characters.find((entry) => entry.id === characterId);
  const elementIds = character.sheet.sections[0].elements.map((element) => element.id);
  assert.ok(elementIds.includes('nouveau') && !elementIds.includes('ancien'), 'snapshot migré vers v2');
  assert.equal(character.templateName, 'Système v2');
  assert.equal(character.values.name, 'Lyra', 'nom conservé');
  assert.equal(character.values.niveau, 3, 'niveau conservé');
  assert.equal(character.values.dex, 8, 'dex=12 invalide en v2 : retour au défaut');
  assert.equal(character.values.pv.current, 20, 'pv borné au nouveau maximum');
  assert.equal(character.values.ancien, undefined, 'valeur du champ retiré supprimée');
  assert.equal(character.values.nouveau, 'nouv', 'nouveau champ initialisé au défaut');
  assert.equal(character.level, 3, 'résumé recalculé');
  assert.equal(character.maxHp, 20);
  assert.equal(character.sheet.actions.length, 1, 'actions de la v2 présentes');

  // L'édition suivante est validée contre le nouveau schéma.
  const repatched = await api(port, `/api/rooms/testmig/characters/${characterId}`, {
    method: 'PATCH', token: adminToken, body: { values: { dex: 10 } },
  });
  assert.equal(repatched.status, 200);
  assert.equal(repatched.body.values.dex, 10);
  const badPatch = await api(port, `/api/rooms/testmig/characters/${characterId}`, {
    method: 'PATCH', token: adminToken, body: { values: { dex: 12 } },
  });
  assert.equal(badPatch.status, 400, 'option retirée refusée après migration');

  // Template supprimé du catalogue : le snapshot de la fiche est conservé.
  await api(port, `/api/admin/templates/${templateId}`, { method: 'DELETE', token: adminToken });
  const afterDelete = await api(port, '/api/rooms/testmig', { token: adminToken });
  const preserved = afterDelete.body.characters.find((entry) => entry.id === characterId);
  assert.ok(preserved.sheet.sections[0].elements.some((element) => element.id === 'nouveau'), 'snapshot conservé après suppression');
});

test('avatar modifiable par le propriétaire avec validation du format', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-avatar-'));
  const port = 46000 + Math.floor(Math.random() * 1000);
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
  const adminToken = await login(port, 'chef', 'secret-admin');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;

  const imported = await api(port, '/api/admin/templates', { method: 'POST', token: adminToken, body: { name: 'Fabula Ultima', schema: example } });
  const templateId = imported.body.id;
  await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'avatarcamp', name: 'Campagne avatar' } });
  await api(port, '/api/admin/campaigns/avatarcamp/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId] } });
  await api(port, '/api/admin/campaigns/avatarcamp/templates', { method: 'PUT', token: adminToken, body: { templateIds: [templateId] } });
  const created = await api(port, '/api/rooms/avatarcamp/characters', { method: 'POST', token: adminToken, body: { templateId, name: 'Lyra' } });
  const characterId = created.body.id;

  // PNG 1x1 valide en data URL.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const updated = await api(port, `/api/rooms/avatarcamp/characters/${characterId}`, { method: 'PATCH', token: adminToken, body: { avatar: png } });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.avatar, png, 'avatar data URL enregistré');

  // Chemins /avatars/ existants toujours acceptés.
  const pathUpdate = await api(port, `/api/rooms/avatarcamp/characters/${characterId}`, { method: 'PATCH', token: adminToken, body: { avatar: '/avatars/lyra.svg' } });
  assert.equal(pathUpdate.status, 200);
  assert.equal(pathUpdate.body.avatar, '/avatars/lyra.svg');

  // Formats dangereux ou invalides refusés.
  for (const avatar of ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', 'https://evil.example/x.png', 42, '']) {
    const rejected = await api(port, `/api/rooms/avatarcamp/characters/${characterId}`, { method: 'PATCH', token: adminToken, body: { avatar } });
    assert.equal(rejected.status, 400, `avatar refusé : ${String(avatar).slice(0, 40)}`);
  }
  const huge = await api(port, `/api/rooms/avatarcamp/characters/${characterId}`, {
    method: 'PATCH', token: adminToken,
    body: { avatar: `data:image/png;base64,${'A'.repeat(3_000_100)}` },
  });
  assert.equal(huge.status, 400, 'avatar trop lourd refusé');

  // Un joueur non associé ne peut pas changer l'avatar.
  const user = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Bob' } });
  const userToken = await login(port, user.body.user.login, user.body.generatedPassword);
  await api(port, '/api/admin/campaigns/avatarcamp/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, user.body.user.id] } });
  const forbidden = await api(port, `/api/rooms/avatarcamp/characters/${characterId}`, { method: 'PATCH', token: userToken, body: { avatar: png } });
  assert.equal(forbidden.status, 403);
});
