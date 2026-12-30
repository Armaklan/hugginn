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
import * as awarenessProtocol from 'y-protocols/awareness';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Attend qu'une condition devienne vraie (évite les sleeps fixes fragiles). */
async function waitFor(condition, description, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) return;
    await sleep(50);
  }
  throw new Error(`Condition non atteinte : ${description}`);
}

const messageSync = 0;
const messageAwareness = 1;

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

async function login(port, login, password) {
  const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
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

/**
 * Client Yjs minimal parlant le protocole y-websocket sur /yjs/<noteId>.
 * Applique les updates reçues à `doc` et renvoie les updates locales.
 */
function connectYjs(port, room, noteId, token, doc) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/yjs/${noteId}?room=${room}&token=${token}`);
    const timer = setTimeout(() => reject(new Error('Connexion Yjs trop longue')), 4000);
    ws.on('error', reject);
    ws.on('open', () => {
      // Sync step 1 du client, comme le fait y-websocket.
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageSync);
      syncProtocol.writeSyncStep1(encoder, doc);
      ws.send(encoding.toUint8Array(encoder));
    });
    ws.on('message', (raw) => {
      const decoder = decoding.createDecoder(new Uint8Array(raw));
      const encoder = encoding.createEncoder();
      const messageType = decoding.readVarUint(decoder);
      if (messageType !== messageSync) return;
      encoding.writeVarUint(encoder, messageSync);
      syncProtocol.readSyncMessage(decoder, encoder, doc, 'test');
      if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
      clearTimeout(timer);
      resolve(ws);
    });
  });
}

function sendUpdate(ws, doc, update) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageSync);
  syncProtocol.writeUpdate(encoder, update);
  ws.send(encoding.toUint8Array(encoder));
}

/** Envoie l'état de présence local (curseur) au serveur, comme y-websocket. */
function sendAwareness(ws, awareness) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageAwareness);
  encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, [awareness.doc.clientID]));
  ws.send(encoding.toUint8Array(encoder));
}

/** Attend un message de présence portant l'état utilisateur attendu. */
function nextAwareness(ws, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', handler); reject(new Error('Présence non relayée')); }, 4000);
    function handler(raw) {
      const decoder = decoding.createDecoder(new Uint8Array(raw));
      if (decoding.readVarUint(decoder) !== messageAwareness) return;
      const update = decoding.readVarUint8Array(decoder);
      const awareness = new awarenessProtocol.Awareness(new Y.Doc());
      awarenessProtocol.applyAwarenessUpdate(awareness, update, 'test');
      for (const state of awareness.getStates().values()) {
        if (state?.user && predicate(state.user)) {
          clearTimeout(timer);
          ws.off('message', handler);
          awareness.destroy();
          resolve(state.user);
          return;
        }
      }
      awareness.destroy();
    }
    ws.on('message', handler);
  });
}

test('journal collaboratif : deux clients Yjs convergent et l\'état est persisté', { timeout: 20000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-yjs-'));
  const port = 41000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: backendRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'mot-de-passe-test' },
    stdio: 'ignore',
  });
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) ws.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => undefined); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForHealth(port);
  const token = await login(port, 'admin', 'mot-de-passe-test');

  // Crée une note « legacy » (markdown seul, sans état Yjs).
  const created = await api(port, '/api/rooms/integration/notes', {
    method: 'POST', token, body: { title: 'Journal de session', content: '# Compte rendu\n\nLes joueurs entrent dans la taverne.' },
  });
  assert.equal(created.status, 201);
  const noteId = created.body.id;
  assert.ok(noteId);
  // La projection ne doit jamais exposer yjsState.
  assert.equal(created.body.yjsState, undefined);

  // Refus sans jeton et sur note inconnue.
  const anonymous = new WebSocket(`ws://127.0.0.1:${port}/yjs/${noteId}?room=integration`);
  const anonResult = await new Promise((resolve) => {
    anonymous.on('error', () => resolve('error'));
    anonymous.on('close', () => resolve('closed'));
    anonymous.on('open', () => resolve('open'));
  });
  assert.notEqual(anonResult, 'open');
  const unknown = new WebSocket(`ws://127.0.0.1:${port}/yjs/00000000-0000-0000-0000-000000000000?room=integration&token=${token}`);
  const unknownResult = await new Promise((resolve) => {
    unknown.on('error', () => resolve('error'));
    unknown.on('close', () => resolve('closed'));
    unknown.on('open', () => resolve('open'));
  });
  assert.notEqual(unknownResult, 'open');

  // Deux clients ouvrent la note : le serveur ne connaît encore aucun état Yjs.
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const wsA = await connectYjs(port, 'integration', noteId, token, docA);
  sockets.push(wsA);
  const wsB = await connectYjs(port, 'integration', noteId, token, docB);
  sockets.push(wsB);
  await sleep(150);

  // Client A écrit dans le fragment partagé (comme le fait y-prosemirror).
  const fragmentA = docA.getXmlFragment('prosemirror');
  const updatePromise = new Promise((resolve) => docB.once('update', resolve));
  docA.transact(() => {
    const paragraph = new Y.XmlElement('paragraph');
    const text = new Y.XmlText('Bonjour la table');
    paragraph.insert(0, [text]);
    fragmentA.insert(0, [paragraph]);
  });
  const updateA = Y.encodeStateAsUpdate(docA);
  sendUpdate(wsA, docA, updateA);
  await updatePromise;
  await waitFor(() => docB.getXmlFragment('prosemirror').length === 1, 'paragraphe de A reçu chez B');

  // Le client B a reçu la modification via le serveur.
  const fragmentB = docB.getXmlFragment('prosemirror');
  assert.equal(fragmentB.length, 1);
  assert.equal(fragmentB.get(0).toString(), '<paragraph>Bonjour la table</paragraph>');

  // Client B répond à son tour : A doit converger.
  const updatePromiseA = new Promise((resolve) => docA.once('update', resolve));
  docB.transact(() => {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('Réponse de B')]);
    fragmentB.insert(1, [paragraph]);
  });
  sendUpdate(wsB, docB, Y.encodeStateAsUpdate(docB));
  await updatePromiseA;
  await waitFor(() => docA.getXmlFragment('prosemirror').length === 2, 'paragraphe de B reçu chez A');
  assert.equal(docA.getXmlFragment('prosemirror').length, 2);

  // Présence (curseurs distants) : l'état utilisateur de A est relayé à B.
  const awarenessA = new awarenessProtocol.Awareness(docA);
  awarenessA.setLocalStateField('user', { name: 'Alice', color: '#d7b46a' });
  const seenByB = nextAwareness(wsB, (user) => user.name === 'Alice');
  sendAwareness(wsA, awarenessA);
  assert.deepEqual(await seenByB, { name: 'Alice', color: '#d7b46a' });
  // À la déconnexion de A, B reçoit le retrait de sa présence (état null).
  const aliceClientId = docA.clientID;
  const removalSeenByB = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { wsB.off('message', handler); reject(new Error('Retrait de présence non relayé')); }, 4000);
    function handler(raw) {
      const decoder = decoding.createDecoder(new Uint8Array(raw));
      if (decoding.readVarUint(decoder) !== messageAwareness) return;
      const updateDecoder = decoding.createDecoder(decoding.readVarUint8Array(decoder));
      const len = decoding.readVarUint(updateDecoder);
      for (let i = 0; i < len; i += 1) {
        const clientID = decoding.readVarUint(updateDecoder);
        decoding.readVarUint(updateDecoder); // horloge
        const state = JSON.parse(decoding.readVarString(updateDecoder));
        if (clientID === aliceClientId && state === null) {
          clearTimeout(timer);
          wsB.off('message', handler);
          resolve(true);
          return;
        }
      }
    }
    wsB.on('message', handler);
  });
  wsA.close();
  assert.equal(await removalSeenByB, true);
  awarenessA.destroy();

  // L'état Yjs est persisté dans la note (debounce 1,5 s côté serveur).
  await waitFor(() => {
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(directory, 'integration.json'), 'utf8'));
      const note = saved.notes.find((entry) => entry.id === noteId);
      if (!note?.yjsState) return false;
      const replayed = new Y.Doc();
      Y.applyUpdate(replayed, Buffer.from(note.yjsState, 'base64'));
      return replayed.getXmlFragment('prosemirror').length === 2;
    } catch { return false; }
  }, 'yjsState persisté avec les 2 paragraphes', 8000);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'integration.json'), 'utf8'));
  const savedNote = saved.notes.find((note) => note.id === noteId);
  assert.ok(savedNote.yjsState, 'yjsState doit être persisté dans le JSON de la salle');

  // La projection REST reste propre (pas de yjsState exposé).
  const room = await api(port, '/api/rooms/integration', { token });
  assert.equal(room.status, 200);
  assert.equal(room.body.notes.find((note) => note.id === noteId).yjsState, undefined);

  // Un nouveau client recharge l'état persisté depuis le serveur.
  wsA.close();
  wsB.close();
  await sleep(300);
  const docC = new Y.Doc();
  const wsC = await connectYjs(port, 'integration', noteId, token, docC);
  sockets.push(wsC);
  await waitFor(() => docC.getXmlFragment('prosemirror').length === 2, 'rechargement des 2 paragraphes chez C');
  assert.equal(docC.getXmlFragment('prosemirror').length, 2);

  // Suppression de la note : le canal est fermé et le document détruit.
  const deleted = await api(port, `/api/rooms/integration/notes/${noteId}`, { method: 'DELETE', token });
  assert.equal(deleted.status, 200);
  const closed = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    wsC.on('close', () => { clearTimeout(timer); resolve(true); });
  });
  assert.equal(closed, true);
});
