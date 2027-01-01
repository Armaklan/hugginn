import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { normalizeRoom } from './roomModel.js';
import { DEFAULT_THEME, isThemeId, normalizeThemeId, THEME_IDS } from '../../shared/themes.js';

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

test('thèmes : identifiants partagés et normalisation des anciennes salles', () => {
  assert.deepEqual(THEME_IDS, ['standard', 'fantasy', 'scifi', 'cyberpunk', 'belle-epoque']);
  assert.equal(DEFAULT_THEME, 'standard');
  assert.equal(isThemeId('fantasy'), true);
  assert.equal(isThemeId('inconnu'), false);
  assert.equal(normalizeThemeId('cyberpunk'), 'cyberpunk');
  assert.equal(normalizeThemeId('inconnu'), 'standard');
  assert.equal(normalizeThemeId(undefined), 'standard');
  assert.equal(normalizeThemeId(42), 'standard');

  // Une ancienne salle sans champ theme reste valide et retombe sur standard.
  const legacy = normalizeRoom({ id: 'legacy', name: 'Ancienne', characters: [], messages: [], rolls: [], notes: [] });
  assert.equal(legacy.theme, 'standard');
  // Une valeur invalide stockée est corrigée à la lecture.
  const corrupted = normalizeRoom({ id: 'corrupted', name: 'Corrupted', theme: 'arc-en-ciel', characters: [], messages: [], rolls: [], notes: [] });
  assert.equal(corrupted.theme, 'standard');
  // Une valeur connue est conservée.
  const themed = normalizeRoom({ id: 'themed', name: 'Thémée', theme: 'belle-epoque', characters: [], messages: [], rolls: [], notes: [] });
  assert.equal(themed.theme, 'belle-epoque');

  // La personnalisation stockée est assainie à la lecture : clés inconnues et
  // couleurs invalides retirées, hex passé en minuscules ; vide = null.
  const legacyCustom = normalizeRoom({ id: 'legacy-custom', name: 'Ancienne', characters: [], messages: [], rolls: [], notes: [] });
  assert.equal(legacyCustom.themeCustom, null);
  const customized = normalizeRoom({ id: 'custom', name: 'Custom', themeCustom: { accent: '#ABC', inconnue: '#fff', texte: 'rouge' }, characters: [], messages: [], rolls: [], notes: [] });
  assert.deepEqual(customized.themeCustom, { accent: '#abc' });
  const emptyCustom = normalizeRoom({ id: 'custom-vide', name: 'Vide', themeCustom: { inconnue: '#fff' }, characters: [], messages: [], rolls: [], notes: [] });
  assert.equal(emptyCustom.themeCustom, null);
});

test('routes thème : droits MJ, validation et diffusion WebSocket', { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-theme-routes-'));
  const port = 48000 + Math.floor(Math.random() * 1000);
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
  // Le thème standard est projeté pour tout le monde, y compris les joueurs.
  assert.equal(adminSocket.initial.state.theme, 'standard');
  assert.equal(playerSocket.initial.state.theme, 'standard');
  assert.equal(playerSocket.initial.state.themeCustom, null);

  // Un joueur ne peut pas changer le thème, ni par REST ni par WebSocket.
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: playerToken, body: { theme: 'fantasy' } })).status, 403);
  playerSocket.ws.send(JSON.stringify({ type: 'theme:set', theme: 'fantasy' }));
  const errorMessage = await new Promise((resolve) => {
    playerSocket.ws.on('message', function handler(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'error') { playerSocket.ws.off('message', handler); resolve(message); }
    });
  });
  assert.match(errorMessage.error, /Réservé au Maître du jeu/);

  // Validation serveur : identifiant inconnu refusé.
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { theme: 'arc-en-ciel' } })).status, 400);
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: {} })).status, 400);

  // Le MJ applique un thème par REST : toute la campagne reçoit la diffusion.
  const playerSeesFantasy = nextState(playerSocket.ws, (state) => state.theme === 'fantasy');
  const applied = await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { theme: 'fantasy' } });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.body, { theme: 'fantasy', custom: null });
  assert.equal((await playerSeesFantasy).theme, 'fantasy');

  // Le thème est aussi visible dans la projection REST de la salle.
  const room = await api(port, '/api/rooms/aldor', { token: playerToken });
  assert.equal(room.status, 200);
  assert.equal(room.body.theme, 'fantasy');
  assert.equal(room.body.themeCustom, null);

  // Changement via WebSocket : le joueur reçoit le nouvel état.
  const playerSeesCyberpunk = nextState(playerSocket.ws, (state) => state.theme === 'cyberpunk');
  adminSocket.ws.send(JSON.stringify({ type: 'theme:set', theme: 'cyberpunk' }));
  assert.equal((await playerSeesCyberpunk).theme, 'cyberpunk');

  // Retour au thème standard.
  const playerSeesStandard = nextState(playerSocket.ws, (state) => state.theme === 'standard');
  adminSocket.ws.send(JSON.stringify({ type: 'theme:set', theme: 'standard' }));
  assert.equal((await playerSeesStandard).theme, 'standard');

  // --- Personnalisation des couleurs de base (MJ) ---
  // Le MJ personnalise des couleurs sans changer de thème (REST) : le thème
  // courant est conservé et toute la campagne reçoit la diffusion.
  const playerSeesCustom = nextState(playerSocket.ws, (state) => state.themeCustom?.accent === '#ff0000');
  const customized = await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { custom: { accent: '#FF0000', bg: '#123456' } } });
  assert.equal(customized.status, 200);
  assert.deepEqual(customized.body, { theme: 'standard', custom: { accent: '#ff0000', bg: '#123456' } });
  const customState = await playerSeesCustom;
  assert.equal(customState.theme, 'standard');
  assert.deepEqual(customState.themeCustom, { accent: '#ff0000', bg: '#123456' });

  // La projection REST du joueur porte aussi la personnalisation.
  const roomCustom = await api(port, '/api/rooms/aldor', { token: playerToken });
  assert.deepEqual(roomCustom.body.themeCustom, { accent: '#ff0000', bg: '#123456' });

  // Un joueur ne peut pas personnaliser (REST 403).
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: playerToken, body: { custom: { accent: '#00ff00' } } })).status, 403);

  // Validation : clé inconnue, hex invalide, personnalisation non objet.
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { custom: { inconnue: '#fff' } } })).status, 400);
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { custom: { accent: 'rouge' } } })).status, 400);
  assert.equal((await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { custom: '#ff0000' } })).status, 400);

  // WebSocket : custom null efface la personnalisation sans changer le thème.
  const playerSeesCustomCleared = nextState(playerSocket.ws, (state) => state.themeCustom === null);
  adminSocket.ws.send(JSON.stringify({ type: 'theme:set', custom: null }));
  assert.equal((await playerSeesCustomCleared).theme, 'standard');

  // Changer de thème efface la personnalisation (sauf custom fourni ensemble).
  await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { custom: { gold: '#aabbcc' } } });
  const playerSeesThemeReset = nextState(playerSocket.ws, (state) => state.theme === 'fantasy' && state.themeCustom === null);
  const themeReset = await api(port, '/api/rooms/aldor/theme', { method: 'PUT', token: adminToken, body: { theme: 'fantasy' } });
  assert.deepEqual(themeReset.body, { theme: 'fantasy', custom: null });
  await playerSeesThemeReset;

  // Personnalisation via WebSocket : le thème courant est conservé.
  const playerSeesGold = nextState(playerSocket.ws, (state) => state.themeCustom?.gold === '#aabbcc');
  adminSocket.ws.send(JSON.stringify({ type: 'theme:set', custom: { gold: '#AABBCC' } }));
  assert.equal((await playerSeesGold).theme, 'fantasy');

  // Le thème et la personnalisation sont persistés (sauvegarde différée).
  await sleep(300);
  const persisted = JSON.parse(fs.readFileSync(path.join(directory, 'aldor.json'), 'utf8'));
  assert.equal(persisted.theme, 'fantasy');
  assert.deepEqual(persisted.themeCustom, { gold: '#aabbcc' });
});
