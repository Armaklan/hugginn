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
 *
 * Les clients qui annoncent `hugginnInit=1` utilisent aussi le marqueur
 * `hugginn.markdownInitialized`. Pour une note sans état initial, un seul de
 * ces clients reçoit d'abord la synchronisation et écrit contenu + marqueur
 * dans une transaction. Les autres attendent ce commit, ce qui évite une
 * double application du Markdown. Les clients historiques sans ce paramètre
 * conservent le protocole y-websocket habituel lorsqu'ils sont seuls, mais sont
 * mis en attente pendant l'initialisation d'un client `hugginnInit` : leurs
 * fragments ne peuvent jamais prouver ni libérer cette initialisation à leur place.
 */

const messageSync = 0;
const messageAwareness = 1;
const TEMPLATE_MAP = 'hugginn';
const TEMPLATE_KEY = 'markdownInitialized';
const PERSIST_DEBOUNCE_MS = 1500;
const parsedInitLease = Number(process.env.HUGGINN_YJS_INIT_LEASE_MS);
const INITIALIZATION_LEASE_MS = Number.isFinite(parsedInitLease) && parsedInitLease > 0
  ? parsedInitLease
  : 30000;

const yjsWss = new WebSocketServer({ noServer: true });
/** `${roomId}/${noteId}` -> document, présence, clients et timers de persistance/initialisation. */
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

function sendInitialState(ws, entry, catchUp = false) {
  if (catchUp) {
    // Son SyncStep1 initial a été ignoré pendant l'attente : lui envoyer
    // d'abord l'état complet pour qu'il puisse confirmer `synced`, puis
    // ouvrir la synchronisation bidirectionnelle habituelle.
    const catchUpEncoder = encoding.createEncoder();
    encoding.writeVarUint(catchUpEncoder, messageSync);
    syncProtocol.writeSyncStep2(catchUpEncoder, entry.doc);
    send(ws, encoding.toUint8Array(catchUpEncoder));
  }
  // Sync step 1 : le client répondra en step 2 avec ce qui lui manque.
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageSync);
  syncProtocol.writeSyncStep1(encoder, entry.doc);
  send(ws, encoding.toUint8Array(encoder));
  // États de présence (curseurs distants) déjà connus.
  const states = entry.awareness.getStates();
  if (states.size > 0) {
    const awarenessEncoder = encoding.createEncoder();
    encoding.writeVarUint(awarenessEncoder, messageAwareness);
    encoding.writeVarUint8Array(awarenessEncoder, awarenessProtocol.encodeAwarenessUpdate(entry.awareness, [...states.keys()]));
    send(ws, encoding.toUint8Array(awarenessEncoder));
  }
}

function clearInitializationLease(entry) {
  if (entry.initializationTimer) clearTimeout(entry.initializationTimer);
  entry.initializationTimer = null;
}

/** Évite qu'un initialisateur connecté mais inactif bloque tous les autres. */
function armInitializationLease(key, entry) {
  clearInitializationLease(entry);
  entry.initializationTimer = setTimeout(() => {
    entry.initializationTimer = null;
    if (entry.destroyed || entry.initialized || !entry.initializer) return;
    const stale = entry.initializer;
    entry.initializer = null;
    stale.yjsRevoked = true;
    stale.yjsWaiting = true;
    entry.waiting.delete(stale);
    // 4409 est un code applicatif permanent : l'ancien provider ne reconstruit
    // pas une boucle de connexion qui reprendrait le verrou.
    try { stale.close(4409, 'Initialisation du journal expirée'); } catch { /* déjà fermée */ }
    promoteNext(key, entry);
  }, INITIALIZATION_LEASE_MS);
  entry.initializationTimer.unref?.();
}

/** Gèle les anciens clients pendant le commit d'un client hugginnInit. */
function fenceLegacyClients(entry) {
  for (const client of entry.clients.keys()) {
    if (client.yjsTemplateAware || client.yjsWaiting || client.yjsRevoked) continue;
    client.yjsWaiting = true;
    entry.waiting.add(client);
  }
}

/** Libère les clients qui attendaient le premier commit d'initialisation. */
function releaseWaiting(key, entry) {
  if (entry.destroyed) return;
  clearInitializationLease(entry);
  entry.initialized = true;
  entry.initializer = null;
  for (const client of [...entry.waiting]) {
    entry.waiting.delete(client);
    if (client.yjsRevoked) continue;
    client.yjsWaiting = false;
    sendInitialState(client, entry, true);
  }
}

/** Promeut le client hugginnInit suivant si l'initialisateur part avant son commit. */
function promoteNext(key, entry) {
  if (entry.destroyed || entry.initialized || entry.initializer) return;
  for (const client of [...entry.waiting]) {
    if (!client.yjsTemplateAware || client.yjsRevoked) continue;
    entry.waiting.delete(client);
    client.yjsWaiting = false;
    entry.initializer = client;
    armInitializationLease(key, entry);
    sendInitialState(client, entry, true);
    return;
  }
  // Sans successeur `hugginnInit`, les anciens clients reprennent leur mode historique.
  // Ils restent néanmoins incapables de libérer de futurs clients `hugginnInit` sans
  // marqueur : une nouvelle initialisation les figera à nouveau.
  for (const client of [...entry.waiting]) {
    if (client.yjsTemplateAware) continue;
    entry.waiting.delete(client);
    if (client.yjsRevoked) continue;
    client.yjsWaiting = false;
    sendInitialState(client, entry, true);
  }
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
  const entry = {
    roomId,
    noteId,
    doc,
    awareness,
    clients: new Map(),
    saveTimer: null,
    initializationTimer: null,
    // Seul le marqueur prouve une initialisation terminée : un fragment peut
    // contenir un paragraphe vide tout en ayant length > 0.
    initialized: doc.getMap(TEMPLATE_MAP).get(TEMPLATE_KEY) === true,
    initializer: null,
    waiting: new Set(),
    destroyed: false,
  };

  doc.on('update', (update, origin) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeUpdate(encoder, update);
    const message = encoding.toUint8Array(encoder);
    for (const client of entry.clients.keys()) {
      // Un client en attente ne reçoit ni update ni sync avant sa libération.
      if (client !== origin && !client.yjsWaiting) send(client, message);
    }
    // Seul le marqueur prouve la fin de l'initialisation. Un fragment historique,
    // même non vide ou réduit à un paragraphe vide, ne libère jamais les
    // clients `hugginnInit` et ne peut pas concurrencer leur application du template.
    const initializedNow = !entry.initialized
      && entry.doc.getMap(TEMPLATE_MAP).get(TEMPLATE_KEY) === true;
    if (initializedNow) {
      // Le marqueur et le contenu sont déjà dans le même update Yjs. On
      // persiste ce commit avant de laisser les clients en attente le lire.
      entry.initialized = true;
      clearInitializationLease(entry);
      entry.initializer = null;
      persistEntry(key, entry);
      releaseWaiting(key, entry);
    } else {
      schedulePersist(key, entry);
    }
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
      if (client !== origin && !client.yjsWaiting) send(client, message);
    }
  });

  docs.set(key, entry);
  return entry;
}

yjsWss.on('connection', (ws, request) => {
  const { roomId, noteId, access, templateAware = false } = request.yjsContext || {};
  const key = `${roomId}/${noteId}`;
  // Identité de la connexion, pour pouvoir révoquer l'accès si la visibilité
  // du journal change pendant l'édition (voir revokeUnauthorizedJournalClients).
  ws.yjsAccess = access || {};
  ws.yjsTemplateAware = templateAware === true;
  ws.yjsWaiting = false;
  ws.yjsRevoked = false;
  let entry;
  try {
    entry = getEntry(roomId, noteId);
  } catch {
    ws.close(1008, 'Note introuvable');
    return;
  }
  entry.clients.set(ws, new Set());

  if (!entry.initialized && !entry.initializer) promoteNext(key, entry);
  if (!entry.initialized && entry.initializer) {
    // Ni un second client `hugginnInit` ni un client historique ne recoit de
    // sync step 1 pendant le commit : son éditeur n'appliquera donc pas le template.
    ws.yjsWaiting = true;
    entry.waiting.add(ws);
  } else if (!entry.initialized && ws.yjsTemplateAware) {
    entry.initializer = ws;
    armInitializationLease(key, entry);
    // Un client historique déjà connecté a pu recevoir l'état initial. On fige
    // ses prochaines sync jusqu'au marqueur pour éviter toute écriture concurrente.
    fenceLegacyClients(entry);
    sendInitialState(ws, entry);
  } else if (!entry.initialized && entry.waiting.size > 0) {
    ws.yjsWaiting = true;
    entry.waiting.add(ws);
  } else {
    // Mode historique uniquement : aucun client `hugginnInit` n'est en cours.
    sendInitialState(ws, entry);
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
    // Les messages de synchronisation d'un client en attente sont ignorés
    // jusqu'à sa promotion/libération ; sa présence peut rester active.
    if (entry.destroyed || ws.yjsRevoked || (ws.yjsWaiting && messageType === messageSync)) return;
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
    if (entry.destroyed) return;
    const controlled = entry.clients.get(ws) || new Set();
    const wasInitializer = entry.initializer === ws;
    entry.waiting.delete(ws);
    entry.clients.delete(ws);
    awarenessProtocol.removeAwarenessStates(entry.awareness, [...controlled], null);
    if (wasInitializer && !entry.initialized) {
      clearInitializationLease(entry);
      entry.initializer = null;
      promoteNext(key, entry);
    }
    if (entry.clients.size === 0) {
      clearInitializationLease(entry);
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
export function handleJournalYjsUpgrade(request, socket, head, { roomId, noteId, access, templateAware = false }) {
  request.yjsContext = { roomId, noteId, access, templateAware };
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
    client.yjsRevoked = true;
    try { client.close(4403, 'Accès refusé'); } catch { /* déjà fermée */ }
  }
}

/** Supprime le document collaboratif d'une note (suppression de la note). */
export function destroyJournalDoc(roomId, noteId) {
  const key = `${roomId}/${noteId}`;
  const entry = docs.get(key);
  if (!entry) return;
  entry.destroyed = true;
  entry.initialized = true;
  clearInitializationLease(entry);
  entry.initializer = null;
  entry.waiting.clear();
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
