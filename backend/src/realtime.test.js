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

function nextMessage(ws, predicate, description = 'Message WebSocket non reçu') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error(description)); }, 4000);
    function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (predicate(message)) {
        clearTimeout(timer); ws.off('message', handler); resolve(message);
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

  // --- Liens entre éléments : mêmes canaux, géométrie dérivée ---
  // Le lien d'exemple de la salle de démonstration est projeté à la connexion.
  assert.ok(alice.initial.state.elements.some((element) => element.id === 'link-lyra-gardien' && element.type === 'link' && element.data.label === 'Menace'));

  // Création REST d'un lien entre deux jetons : assaini puis diffusé à Bob.
  const bobSeesLink = nextState(bob.ws, (state) => state.elements.some((element) => element.id === 'link-test'));
  const linkResponse = await fetch(`http://127.0.0.1:${port}/api/rooms/integration/elements`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ id: 'link-test', type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, data: { from: 'token-kael', to: 'token-nyx', label: 'Alliés', arrowTo: true } }),
  });
  assert.equal(linkResponse.status, 201);
  const createdLink = await linkResponse.json();
  assert.equal(createdLink.data.label, 'Alliés');
  assert.equal(createdLink.data.arrowTo, true);
  assert.ok(createdLink.width > 100, 'rectangle stocké recalculé depuis la géométrie');
  const linkState = await bobSeesLink;
  const linkBefore = linkState.elements.find((element) => element.id === 'link-test');

  // Extrémité invalide : refusée sans mutation.
  const invalidLink = await fetch(`http://127.0.0.1:${port}/api/rooms/integration/elements`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type: 'link', data: { from: 'token-kael', to: 'inconnu' } }),
  });
  assert.equal(invalidLink.status, 400);

  // Déplacer une extrémité par WebSocket : le rectangle stocké du lien suit
  // dans l'état diffusé, et les bornes du monde s'agrandissent.
  const bobSeesLinkMove = nextState(bob.ws, (state) => {
    const item = state.elements.find((element) => element.id === 'link-test');
    return item && (item.x !== linkBefore.x || item.y !== linkBefore.y);
  });
  alice.ws.send(JSON.stringify({ type: 'element:update', id: 'token-nyx', patch: { x: 2500, y: 1500 } }));
  const movedLinkState = await bobSeesLinkMove;
  assert.ok(movedLinkState.board.bounds.maxX >= 2500 && movedLinkState.board.bounds.maxY >= 1500);

  // Suppression WebSocket d'une extrémité : cascade diffusée, le lien part avec elle.
  const bobSeesCascade = nextState(bob.ws, (state) => !state.elements.some((element) => element.id === 'token-nyx'));
  alice.ws.send(JSON.stringify({ type: 'element:delete', id: 'token-nyx' }));
  const cascadedState = await bobSeesCascade;
  assert.ok(!cascadedState.elements.some((element) => element.id === 'link-test'), 'le lien est emporté par son extrémité');
  assert.ok(cascadedState.elements.some((element) => element.id === 'link-lyra-gardien'), 'les autres liens survivent');
});

test('couleur de dés : présence enrichie, changement temps réel, droits MJ et jets', { timeout: 20000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-dice-realtime-'));
  const port = 37000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], { cwd: backendRoot, env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'mot-de-passe-test' }, stdio: 'ignore' });
  let admin;
  let player;
  let playerTab;
  t.after(async () => {
    admin?.ws.close(); player?.ws.close(); playerTab?.ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const adminToken = await login(port, 'admin', 'mot-de-passe-test');
  const adminId = (await api(port, '/api/auth/me', { token: adminToken })).body.user.id;

  // Campagne dédiée + joueur membre (requis pour ouvrir le WebSocket).
  assert.equal((await api(port, '/api/admin/campaigns', { method: 'POST', token: adminToken, body: { id: 'integration', name: 'Intégration' } })).status, 201);
  const created = await api(port, '/api/admin/users', { method: 'POST', token: adminToken, body: { displayName: 'Bob' } });
  assert.equal(created.status, 201);
  const playerId = created.body.user.id;
  const playerToken = await login(port, created.body.user.login, created.body.generatedPassword);
  assert.equal((await api(port, '/api/admin/campaigns/integration/members', { method: 'PUT', token: adminToken, body: { userIds: [adminId, playerId] } })).status, 200);

  admin = await connect(port, 'Alice', adminToken);
  player = await connect(port, 'Bob', playerToken);

  // (a) init expose self.userId et self.diceColor, aussi dans presence[].
  assert.equal(admin.initial.self.userId, adminId);
  assert.equal(admin.initial.self.diceColor, '#d7b46a'); // couleur réservée au MJ
  assert.equal(player.initial.self.userId, playerId);
  assert.equal(player.initial.self.diceColor, '#7f9fb2'); // première teinte libre (index 0 réservé MJ)
  assert.match(player.initial.self.diceColor, /^#[0-9a-f]{6}$/);
  assert.equal(player.initial.presence.find((p) => p.userId === adminId).diceColor, '#d7b46a');
  assert.equal(player.initial.presence.find((p) => p.userId === playerId).diceColor, '#7f9fb2');
  // La couleur assignée à la connexion est persistée pour les reconnexions.
  assert.equal((await api(port, '/api/auth/me', { token: playerToken })).body.user.diceColor, '#7f9fb2');

  // Deux connexions du même compte restent techniques, mais partagent sa couleur.
  playerTab = await connect(port, 'Bob second onglet', playerToken);
  assert.equal(playerTab.initial.presence.filter((p) => p.userId === playerId).length, 2);

  // (b) le joueur change sa couleur : broadcast 'presence' pour tout le monde.
  const allTabsHaveColor = (message, color) => {
    if (message.type !== 'presence') return false;
    const tabs = message.presence.filter((p) => p.userId === playerId);
    return tabs.length === 2 && tabs.every((p) => p.diceColor === color);
  };
  const seenByAdmin = nextMessage(admin.ws, (m) => allTabsHaveColor(m, '#123456'), 'Présence du joueur non reçue par le MJ');
  const seenByPlayer = nextMessage(player.ws, (m) => allTabsHaveColor(m, '#123456'), 'Présence du joueur non reçue par lui-même');
  player.ws.send(JSON.stringify({ type: 'presence:diceColor', color: '#123456' }));
  await seenByAdmin;
  const presenceMessage = await seenByPlayer;
  // La couleur de chat (presence.color) reste indépendante et inchangée.
  assert.equal(presenceMessage.presence.find((p) => p.userId === playerId).color, player.initial.self.color);
  assert.equal((await api(port, '/api/auth/me', { token: playerToken })).body.user.diceColor, '#123456');

  // Couleur invalide : erreur explicite, format #rrggbb attendu.
  const invalidColor = nextMessage(player.ws, (m) => m.type === 'error' && /Couleur de dés invalide \(format #rrggbb attendu\)/.test(m.error), 'Erreur de couleur invalide non reçue');
  player.ws.send(JSON.stringify({ type: 'presence:diceColor', color: 'rouge' }));
  await invalidColor;

  // (c) un non-admin ne peut pas cibler un autre utilisateur.
  const forbidden = nextMessage(player.ws, (m) => m.type === 'error' && m.error === 'Réservé au Maître du jeu', 'Erreur « Réservé au Maître du jeu » non reçue');
  player.ws.send(JSON.stringify({ type: 'presence:diceColor', color: '#654321', userId: adminId }));
  assert.equal((await forbidden).error, 'Réservé au Maître du jeu');

  // Le MJ peut, lui, changer la couleur d'un joueur (persistance comprise).
  const adminChange = nextMessage(player.ws, (m) => allTabsHaveColor(m, '#abcdef')
    && m.presence.some((p) => p.userId === adminId && p.diceColor === '#d7b46a'), 'Changement de couleur par le MJ non reçu');
  admin.ws.send(JSON.stringify({ type: 'presence:diceColor', color: '#ABCDEF', userId: playerId }));
  await adminChange;
  assert.equal((await api(port, '/api/auth/me', { token: playerToken })).body.user.diceColor, '#abcdef');

  // (d) le jet WebSocket porte la diceColor de la présence.
  const rollSeen = nextState(player.ws, (state) => state.rolls.some((roll) => roll.author === 'Bob' && roll.diceColor === '#abcdef'), 'Jet avec diceColor non reçu');
  player.ws.send(JSON.stringify({ type: 'roll', formula: '1d20' }));
  const stateWithRoll = await rollSeen;
  const roll = stateWithRoll.rolls.find((entry) => entry.author === 'Bob');
  assert.equal(roll.diceColor, '#abcdef');
  assert.equal(roll.color, player.initial.self.color); // couleur de chat inchangée
  assert.equal(roll.formula, '1d20');
  assert.ok(Array.isArray(roll.results));

  // Jets HTTP : diceColor du body prioritaire, sinon préférence persistée du compte.
  const httpRoll = await api(port, '/api/rooms/integration/rolls', { method: 'POST', token: playerToken, body: { formula: '2d6+3', author: 'Bob', diceColor: '#0A0B0C' } });
  assert.equal(httpRoll.status, 201);
  assert.equal(httpRoll.body.diceColor, '#0a0b0c');
  const httpRollDefault = await api(port, '/api/rooms/integration/rolls', { method: 'POST', token: playerToken, body: { formula: '1d20', author: 'Bob' } });
  assert.equal(httpRollDefault.status, 201);
  assert.equal(httpRollDefault.body.diceColor, '#abcdef');
});

test('elements:patch applique un lot atomique et le verrou bloque la géométrie en WebSocket', { timeout: 20000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-realtime-patch-'));
  const port = 39000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], { cwd: backendRoot, env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'mot-de-passe-test' }, stdio: 'ignore' });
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
  const sceneId = alice.initial.state.sceneId;
  const send = (ws, payload) => ws.send(JSON.stringify({ ...payload, sceneId }));

  for (const id of ['patch-a', 'patch-b']) {
    const seen = nextState(bob.ws, (state) => state.elements.some((element) => element.id === id));
    send(alice.ws, { type: 'element:add', element: { id, type: 'note', x: 0, y: 0, width: 100, height: 80, rotation: 0, z: 1, data: {} } });
    await seen;
  }

  // Un seul message pour déplacer, empiler, grouper et verrouiller : une révision.
  const revisionBefore = (await api(port, '/api/rooms/integration', { token })).body.revision;
  const bobSeesPatch = nextState(bob.ws, (state) => {
    const a = state.elements.find((element) => element.id === 'patch-a');
    const b = state.elements.find((element) => element.id === 'patch-b');
    return a?.x === 50 && a?.groupId === 'g-ws' && b?.locked === true && b?.x === 250;
  });
  send(alice.ws, { type: 'elements:patch', patches: [
    { id: 'patch-a', patch: { x: 50, y: 60, z: 5, groupId: 'g-ws' } },
    { id: 'patch-b', patch: { x: 250, y: 60, groupId: 'g-ws', locked: true } },
  ] });
  const patched = await bobSeesPatch;
  assert.equal(patched.elements.find((element) => element.id === 'patch-a').z, 5);
  assert.equal(patched.revision, revisionBefore + 1, 'le lot ne doit incrémenter la révision que d’un cran');

  // Le verrou est appliqué par le serveur sur le canal WebSocket aussi
  // (l'erreur n'est renvoyée qu'à l'émetteur du message fautif).
  const errorMessage = nextMessage(alice.ws, (message) => message.type === 'error' && message.error.includes('verrouillé'), 'Erreur de verrou non reçue');
  send(alice.ws, { type: 'element:update', id: 'patch-b', patch: { x: 999 } });
  await errorMessage;
  const stillLocked = await api(port, '/api/rooms/integration', { token });
  assert.equal(stillLocked.body.elements.find((element) => element.id === 'patch-b').x, 250);

  // Une carte créée par WebSocket reçoit sa note de contenu, supprimée avec elle.
  const bobSeesCard = nextState(bob.ws, (state) => state.elements.some((element) => element.id === 'patch-card' && element.data.noteId === 'patch-card-note'));
  send(alice.ws, { type: 'element:add', element: { id: 'patch-card', type: 'card', x: 10, y: 10, width: 280, height: 170, rotation: 0, z: 1, data: { label: 'Carte WS', color: '#9b87b8', tags: ['indice'], noteId: 'patch-card-note' } } });
  const cardState = await bobSeesCard;
  const cardNote = cardState.notes.find((note) => note.id === 'patch-card-note');
  assert.equal(cardNote.kind, 'card');
  assert.equal(cardState.elements.find((element) => element.id === 'patch-card').data.label, 'Carte WS');

  const bobSeesDelete = nextState(bob.ws, (state) => !state.elements.some((element) => element.id === 'patch-card') && !state.notes.some((note) => note.id === 'patch-card-note'));
  send(alice.ws, { type: 'element:delete', id: 'patch-card' });
  await bobSeesDelete;
});
