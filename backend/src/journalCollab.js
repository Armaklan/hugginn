import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { getNote, setNoteYjsState } from './store.js';

/**
 * Canal collaboratif des journals (éditeur Crepe/Milkdown + Yjs).
 *
 * Le protocole est celui de y-websocket : chaque note possède un Y.Doc
 * côté serveur, synchronisé avec les éditeurs ouverts via `/yjs/<noteId>`.
 * L'état du document est persisté dans la note (`yjsState`, base64) au fil
 * de l'eau ; le markdown de la note reste une projection alimentée par les
 * clients (aperçu de liste, API REST).
 */

const messageSync = 0;
const messageAwareness = 1;
const PERSIST_DEBOUNCE_MS = 1500;

const yjsWss = new WebSocketServer({ noServer: true });
/** `${roomId}/${noteId}` -> { roomId, noteId, doc, awareness, clients, saveTimer } */
const docs = new Map();

function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(message);
}

function persistEntry(key, entry) {
  if (entry.saveTimer) {
    clearTimeout(entry.saveTimer);
    entry.saveTimer = null;
  }
  try {
    const update = Y.encodeStateAsUpdate(entry.doc);
    setNoteYjsState(entry.roomId, entry.noteId, Buffer.from(update).toString('base64'));
  } catch (error) {
    // La note a pu être supprimée entre-temps : rien à persister.
    if (error?.status !== 404) console.error(`Persistance Yjs de ${key}:`, error);
  }
}

function schedulePersist(key, entry) {
  if (entry.saveTimer) clearTimeout(entry.saveTimer);
  entry.saveTimer = setTimeout(() => {
    entry.saveTimer = null;
    persistEntry(key, entry);
  }, PERSIST_DEBOUNCE_MS);
  entry.saveTimer.unref?.();
}

function getEntry(roomId, noteId) {
  const key = `${roomId}/${noteId}`;
  const existing = docs.get(key);
  if (existing) return existing;

  // getNote lève 404 si la note n'existe pas : le caller ferme la connexion.
  const note = getNote(roomId, noteId);
  const doc = new Y.Doc();
  if (note.yjsState) {
    try {
      Y.applyUpdate(doc, Buffer.from(note.yjsState, 'base64'));
    } catch (error) {
      console.error(`État Yjs illisible pour ${key}, document reparti de zéro:`, error);
    }
  }
  const awareness = new awarenessProtocol.Awareness(doc);
  const entry = { roomId, noteId, doc, awareness, clients: new Map(), saveTimer: null };

  doc.on('update', (update, origin) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeUpdate(encoder, update);
    const message = encoding.toUint8Array(encoder);
    for (const client of entry.clients.keys()) {
      if (client !== origin) send(client, message);
    }
    schedulePersist(key, entry);
  });

  awareness.on('update', ({ added, updated, removed }, origin) => {
    const changed = added.concat(updated, removed);
    // Mémorise les clientIDs contrôlés par chaque connexion pour pouvoir
    // retirer leur présence (curseurs) à la déconnexion.
    const controlled = origin ? entry.clients.get(origin) : null;
    if (controlled) {
      for (const id of added) controlled.add(id);
      for (const id of removed) controlled.delete(id);
    }
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageAwareness);
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    const message = encoding.toUint8Array(encoder);
    for (const client of entry.clients.keys()) {
      if (client !== origin) send(client, message);
    }
  });

  docs.set(key, entry);
  return entry;
}

yjsWss.on('connection', (ws, request) => {
  const { roomId, noteId, access } = request.yjsContext || {};
  const key = `${roomId}/${noteId}`;
  // Identité de la connexion, pour pouvoir révoquer l'accès si la visibilité
  // du journal change pendant l'édition (voir revokeUnauthorizedJournalClients).
  ws.yjsAccess = access || {};
  let entry;
  try {
    entry = getEntry(roomId, noteId);
  } catch {
    ws.close(1008, 'Note introuvable');
    return;
  }
  entry.clients.set(ws, new Set());

  // Sync step 1 : le client répondra en step 2 avec ce qui lui manque.
  {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeSyncStep1(encoder, entry.doc);
    send(ws, encoding.toUint8Array(encoder));
  }
  // États de présence (curseurs distants) déjà connus.
  const states = entry.awareness.getStates();
  if (states.size > 0) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageAwareness);
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(entry.awareness, [...states.keys()]));
    send(ws, encoding.toUint8Array(encoder));
  }

  ws.on('message', (raw) => {
    const decoder = decoding.createDecoder(new Uint8Array(raw));
    const encoder = encoding.createEncoder();
    let messageType;
    try {
      messageType = decoding.readVarUint(decoder);
    } catch {
      return;
    }
    try {
      switch (messageType) {
        case messageSync: {
          encoding.writeVarUint(encoder, messageSync);
          syncProtocol.readSyncMessage(decoder, encoder, entry.doc, ws);
          if (encoding.length(encoder) > 1) send(ws, encoding.toUint8Array(encoder));
          break;
        }
        case messageAwareness: {
          awarenessProtocol.applyAwarenessUpdate(entry.awareness, decoding.readVarUint8Array(decoder), ws);
          break;
        }
        default:
          break;
      }
    } catch (error) {
      console.error(`Message Yjs invalide sur ${key}:`, error);
    }
  });

  ws.on('close', () => {
    const controlled = entry.clients.get(ws) || new Set();
    entry.clients.delete(ws);
    awarenessProtocol.removeAwarenessStates(entry.awareness, [...controlled], null);
    if (entry.clients.size === 0) {
      // Plus personne n'édite : on persiste tout de suite et on libère le
      // document ; la prochaine connexion le recharge depuis la note.
      persistEntry(key, entry);
      entry.doc.destroy();
      entry.awareness.destroy();
      docs.delete(key);
    }
  });
});

/** Point d'entrée appelé par le serveur HTTP après authentification. */
export function handleJournalYjsUpgrade(request, socket, head, { roomId, noteId, access }) {
  request.yjsContext = { roomId, noteId, access };
  yjsWss.handleUpgrade(request, socket, head, (ws) => {
    yjsWss.emit('connection', ws, request);
  });
}

/**
 * Ferme les connexions d'un journal dont l'accès vient d'être retiré (passage
 * en privé, joueur retiré de la liste des autorisés). `canAccess` reçoit le
 * contexte d'accès de chaque connexion ({ user, fullAccess, isGm }).
 * 4403 : code applicatif permanent — les providers y-websocket ne retentent
 * pas la connexion (plage 4400-4499).
 */
export function revokeUnauthorizedJournalClients(roomId, noteId, canAccess) {
  const entry = docs.get(`${roomId}/${noteId}`);
  if (!entry) return;
  for (const client of entry.clients.keys()) {
    if (canAccess(client.yjsAccess || {})) continue;
    try { client.close(4403, 'Accès refusé'); } catch { /* déjà fermée */ }
  }
}

/** Supprime le document collaboratif d'une note (suppression de la note). */
export function destroyJournalDoc(roomId, noteId) {
  const key = `${roomId}/${noteId}`;
  const entry = docs.get(key);
  if (!entry) return;
  if (entry.saveTimer) clearTimeout(entry.saveTimer);
  for (const client of entry.clients.keys()) {
    // 4404 : code applicatif permanent — les providers y-websocket ne
    // retentent pas la connexion (plage 4400-4499).
    try { client.close(4404, 'Note supprimée'); } catch { /* déjà fermée */ }
  }
  entry.clients.clear();
  entry.doc.destroy();
  entry.awareness.destroy();
  docs.delete(key);
}

/** Persiste tous les documents ouverts (arrêt du serveur). */
export function flushJournalCollab() {
  for (const [key, entry] of docs) persistEntry(key, entry);
}
