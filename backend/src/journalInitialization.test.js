import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const messageSync = 0;

async function waitFor(condition, description, timeoutMs = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (condition()) return;
    await sleep(40);
  }
  throw new Error(`Condition non atteinte : ${description}`);
}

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

/** Client y-websocket minimal, avec ou sans le protocole d'initialisation Hugginn. */
function connectClient(port, room, noteId, token, templateAware) {
  const doc = new Y.Doc();
  const init = templateAware ? '&hugginnInit=1' : '';
  const ws = new WebSocket(`ws://127.0.0.1:${port}/yjs/${noteId}?room=${room}&token=${encodeURIComponent(token)}${init}`);
  const client = { ws, doc, synced: false };
  ws.on('open', () => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeSyncStep1(encoder, doc);
    ws.send(encoding.toUint8Array(encoder));
  });
  ws.on('message', (raw) => {
    const decoder = decoding.createDecoder(new Uint8Array(raw));
    if (decoding.readVarUint(decoder) !== messageSync) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    const type = syncProtocol.readSyncMessage(decoder, encoder, doc, 'test');
    if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
    if (type === syncProtocol.messageYjsSyncStep2) client.synced = true;
  });
  return client;
}

function connectAware(port, room, noteId, token) {
  return connectClient(port, room, noteId, token, true);
}

function connectLegacy(port, room, noteId, token) {
  return connectClient(port, room, noteId, token, false);
}

function sendUpdate(client) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageSync);
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(client.doc));
  client.ws.send(encoding.toUint8Array(encoder));
}

function commitTemplate(client, text) {
  client.doc.transact(() => {
    if (text) {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [new Y.XmlText(text)]);
      client.doc.getXmlFragment('prosemirror').insert(0, [paragraph]);
    }
    client.doc.getMap('hugginn').set('markdownInitialized', true);
  });
  sendUpdate(client);
}

async function setup(t, { leaseMs = null } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-journal-init-'));
  const port = 52000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: directory,
      ADMIN_LOGIN: 'admin',
      ADMIN_PASSWORD: 'secret',
      ...(leaseMs ? { HUGGINN_YJS_INIT_LEASE_MS: String(leaseMs) } : {}),
    },
    stdio: 'ignore',
  });
  const clients = [];
  t.after(async () => {
    for (const client of clients) { client.ws.close(); client.doc.destroy(); }
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const login = await api(port, '/api/auth/login', { method: 'POST', body: { login: 'admin', password: 'secret' } });
  const token = login.body.token;
  const created = await api(port, '/api/rooms/init/notes', { method: 'POST', token, body: { title: 'Importé', content: '# Importé' } });
  assert.equal(created.status, 201);
  return { port, token, noteId: created.body.id, clients };
}

test('initialisation Yjs : un seul client amorce le Markdown et libère les autres après le marqueur', { timeout: 20000 }, async (t) => {
  const { port, token, noteId, clients } = await setup(t);
  const first = connectAware(port, 'init', noteId, token);
  const second = connectAware(port, 'init', noteId, token);
  clients.push(first, second);
  await waitFor(() => first.synced, 'premier client synchronisé');
  await sleep(180);
  assert.equal(second.synced, false, 'le second client attend le commit initial');

  commitTemplate(first, 'Importé');
  await waitFor(() => second.synced, 'second client libéré');
  await waitFor(() => second.doc.getMap('hugginn').get('markdownInitialized') === true, 'marqueur reçu');
  assert.equal(second.doc.getXmlFragment('prosemirror').length, 1, 'une seule copie du contenu');
  assert.equal(second.doc.getXmlFragment('prosemirror').get(0).toString(), '<paragraph>Importé</paragraph>');
});

test('initialisation Yjs : le départ de l’initialisateur promeut le client suivant, marqueur vide compris', { timeout: 20000 }, async (t) => {
  const { port, token, noteId, clients } = await setup(t);
  const first = connectAware(port, 'init', noteId, token);
  const second = connectAware(port, 'init', noteId, token);
  clients.push(first, second);
  await waitFor(() => first.synced, 'premier client synchronisé');
  await sleep(120);
  assert.equal(second.synced, false);
  first.ws.close();
  await waitFor(() => second.synced, 'second client promu après déconnexion');

  // Un Markdown vide ne produit aucun fragment, mais son marqueur suffit à
  // terminer l'initialisation et à libérer les prochaines connexions.
  commitTemplate(second, '');
  const third = connectAware(port, 'init', noteId, token);
  clients.push(third);
  await waitFor(() => third.synced, 'troisième client synchronisé après marqueur vide');
  assert.equal(third.doc.getMap('hugginn').get('markdownInitialized'), true);
  assert.equal(third.doc.getXmlFragment('prosemirror').length, 0);
});

test('initialisation Yjs : un legacy qui écrit pendant l’attente ne libère pas les clients aware', { timeout: 20000 }, async (t) => {
  const { port, token, noteId, clients } = await setup(t);
  const initializer = connectAware(port, 'init', noteId, token);
  clients.push(initializer);
  await waitFor(() => initializer.synced, 'initialisateur synchronisé');
  const legacy = connectLegacy(port, 'init', noteId, token);
  const waiter = connectAware(port, 'init', noteId, token);
  clients.push(legacy, waiter);
  await waitFor(() => legacy.ws.readyState === WebSocket.OPEN, 'connexion legacy ouverte');
  await sleep(150);
  assert.equal(legacy.synced, false, 'le legacy attend le marqueur');
  assert.equal(waiter.synced, false);

  legacy.doc.transact(() => {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('écriture legacy concurrente')]);
    legacy.doc.getXmlFragment('prosemirror').insert(0, [paragraph]);
  });
  sendUpdate(legacy);
  await sleep(200);
  assert.equal(waiter.synced, false, 'le fragment legacy ne libère pas le waiter');
  assert.equal(initializer.doc.getMap('hugginn').get('markdownInitialized'), undefined);

  commitTemplate(initializer, 'Importé');
  await waitFor(() => waiter.synced, 'waiter libéré par le vrai marqueur');
  await waitFor(() => legacy.synced, 'legacy libéré par le vrai marqueur');
  assert.equal(waiter.doc.getMap('hugginn').get('markdownInitialized'), true);
});

test('initialisation Yjs : un legacy déjà connecté est figé lors de l’arrivée d’un client aware', { timeout: 20000 }, async (t) => {
  const { port, token, noteId, clients } = await setup(t);
  const legacy = connectLegacy(port, 'init', noteId, token);
  clients.push(legacy);
  await waitFor(() => legacy.synced, 'legacy historique synchronisé');
  const initializer = connectAware(port, 'init', noteId, token);
  clients.push(initializer);
  await waitFor(() => initializer.synced, 'initialisateur aware synchronisé');
  const waiter = connectAware(port, 'init', noteId, token);
  clients.push(waiter);
  await sleep(150);
  assert.equal(waiter.synced, false);

  // Ce paragraphe vide aurait autrefois suffi à libérer le waiter via length > 0.
  legacy.doc.transact(() => {
    const paragraph = new Y.XmlElement('paragraph');
    legacy.doc.getXmlFragment('prosemirror').insert(0, [paragraph]);
  });
  sendUpdate(legacy);
  await sleep(200);
  assert.equal(waiter.synced, false, 'le paragraphe vide legacy ne termine pas l’initialisation');

  commitTemplate(initializer, 'Importé');
  await waitFor(() => waiter.synced, 'waiter libéré après le commit aware');
  assert.equal(waiter.doc.getMap('hugginn').get('markdownInitialized'), true);
});

test('initialisation Yjs : un initialisateur inactif expire et cède la main', { timeout: 20000 }, async (t) => {
  const { port, token, noteId, clients } = await setup(t, { leaseMs: 250 });
  const stale = connectAware(port, 'init', noteId, token);
  clients.push(stale);
  await waitFor(() => stale.synced, 'premier initialisateur synchronisé');
  const staleClosed = new Promise((resolve) => stale.ws.on('close', (code) => resolve(code)));
  const next = connectAware(port, 'init', noteId, token);
  clients.push(next);
  await waitFor(() => next.synced, 'successeur promu après expiration', 5000);
  assert.equal(await staleClosed, 4409);
  assert.equal(next.doc.getMap('hugginn').get('markdownInitialized'), undefined);

  commitTemplate(next, 'Importé');
  const third = connectAware(port, 'init', noteId, token);
  clients.push(third);
  await waitFor(() => third.synced, 'nouveau client synchronisé après commit du successeur');
  assert.equal(third.doc.getMap('hugginn').get('markdownInitialized'), true);
});
