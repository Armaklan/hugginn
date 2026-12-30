import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSeedRoom, createEmptyRoom, DEFAULT_ROOM_ID } from './seed.js';
import { expandBoardForElement, expandBoardForElements, normalizeBoard } from './geometry.js';
import {
  clone, createEmptyBoard, getScene, httpError, normalizeRoom, normalizeScene,
  projectRoom, sceneSummary,
} from './roomModel.js';

const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
export const DATA_DIR = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
const rooms = new Map();
const saveTimers = new Map();
fs.mkdirSync(DATA_DIR, { recursive: true });

function safeRoomId(roomId = DEFAULT_ROOM_ID) {
  const id = String(roomId);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    throw httpError(400, 'Identifiant de salle invalide');
  }
  return id;
}

function roomFile(roomId) {
  return path.join(DATA_DIR, `${safeRoomId(roomId)}.json`);
}

export function getRoom(roomId = DEFAULT_ROOM_ID) {
  const id = safeRoomId(roomId);
  if (rooms.has(id)) return clone(rooms.get(id));
  let state;
  let migrated = false;
  try {
    state = JSON.parse(fs.readFileSync(roomFile(id), 'utf8'));
    migrated = !Array.isArray(state.scenes) || state.scenes.length === 0;
  } catch (error) {
    if (error.code === 'ENOENT') {
      state = createSeedRoom(id);
      migrated = true;
    } else {
      // Fail closed : ne jamais remplacer en mémoire un fichier existant
      // illisible, sinon une mutation ultérieure pourrait l’écraser.
      console.error(`Lecture de ${id}:`, error.message);
      throw httpError(500, `Salle « ${id} » illisible ; fichier original conservé`);
    }
  }
  rooms.set(id, normalizeRoom(state));
  if (migrated) scheduleSave(id);
  return clone(rooms.get(id));
}

/** Projection filtrée pour un utilisateur, sans exposer les autres scènes. */
export function getRoomForUser(roomId, user, options = {}) {
  return projectRoom(getRoom(roomId), user, options);
}

function persist(roomId) {
  const state = rooms.get(roomId);
  if (!state) return;
  const file = roomFile(roomId);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2));
  fs.renameSync(temporary, file);
}

function scheduleSave(roomId) {
  clearTimeout(saveTimers.get(roomId));
  saveTimers.set(roomId, setTimeout(() => {
    try { persist(roomId); } catch (error) { console.error(`Sauvegarde de ${roomId}:`, error); }
    saveTimers.delete(roomId);
  }, 120));
}

export function mutateRoom(roomId, mutation) {
  const id = safeRoomId(roomId);
  const current = rooms.get(id) || (getRoom(id), rooms.get(id));
  // La mutation travaille sur une copie : une erreur ne laisse aucune
  // modification partielle en mémoire et ne programme aucune sauvegarde.
  const draft = clone(current);
  normalizeRoom(draft);
  const result = mutation(draft);
  draft.revision = (draft.revision || 0) + 1;
  draft.updatedAt = new Date().toISOString();
  rooms.set(id, draft);
  scheduleSave(id);
  return result === undefined ? clone(draft) : clone(result);
}

function mutateScene(roomId, sceneId, mutation) {
  return mutateRoom(roomId, (state) => {
    const scene = getScene(state, sceneId || state.activeSceneId);
    const result = mutation(state, scene);
    scene.updatedAt = new Date().toISOString();
    return result;
  });
}

/** Initialise une campagne avec une première scène publique vide. */
export function ensureRoom(roomId, name) {
  const id = safeRoomId(roomId);
  if (rooms.has(id)) return clone(rooms.get(id));
  if (fs.existsSync(roomFile(id))) return getRoom(id);
  const state = normalizeRoom(createEmptyRoom(id, name));
  rooms.set(id, state);
  scheduleSave(id);
  return clone(state);
}

export function flush() {
  for (const [roomId, timer] of saveTimers) {
    clearTimeout(timer);
    try { persist(roomId); } catch (error) { console.error(error); }
    saveTimers.delete(roomId);
  }
}

// --- Tableaux blancs des scènes ---------------------------------------------

export function addElement(roomId, element, sceneId = null) {
  return mutateScene(roomId, sceneId, (state, scene) => {
    const item = { ...element, id: element.id || crypto.randomUUID(), z: element.z ?? scene.elements.length + 1 };
    scene.elements = [...scene.elements.filter((entry) => entry.id !== item.id), item];
    scene.board = expandBoardForElement(scene.board, item);
    return clone(item);
  });
}

export function updateElement(roomId, elementId, patch, sceneId = null) {
  return mutateScene(roomId, sceneId, (state, scene) => {
    const index = scene.elements.findIndex((entry) => entry.id === elementId);
    if (index === -1) throw httpError(404, 'Élément introuvable');
    const previous = scene.elements[index];
    const item = { ...previous, ...patch, id: previous.id, data: { ...previous.data, ...(patch.data || {}) } };
    scene.elements[index] = item;
    scene.board = expandBoardForElement(scene.board, item);
    return clone(item);
  });
}

export function deleteElement(roomId, elementId, sceneId = null) {
  return mutateScene(roomId, sceneId, (state, scene) => {
    const exists = scene.elements.some((entry) => entry.id === elementId);
    if (!exists) throw httpError(404, 'Élément introuvable');
    scene.elements = scene.elements.filter((entry) => entry.id !== elementId);
    return { id: elementId };
  });
}

export function updateBoard(roomId, patch, sceneId = null) {
  return mutateScene(roomId, sceneId, (state, scene) => {
    scene.board = normalizeBoard({
      ...scene.board,
      ...patch,
      bounds: { ...scene.board.bounds, ...(patch.bounds || {}) },
    });
    return clone(scene.board);
  });
}

export function replaceElements(roomId, elements, sceneId = null) {
  if (!Array.isArray(elements)) throw httpError(400, 'elements doit être un tableau');
  return mutateScene(roomId, sceneId, (state, scene) => {
    scene.elements = clone(elements);
    scene.board = expandBoardForElements(scene.board, scene.elements);
    return clone(scene.elements);
  });
}

// --- Gestion des scènes ------------------------------------------------------

export function createScene(roomId, payload = {}, ownerId = null) {
  const name = String(payload.name || '').trim().slice(0, 80);
  if (!name) throw httpError(400, 'Le nom de la scène est requis');
  const visibility = payload.visibility || 'public';
  if (!['public', 'private'].includes(visibility)) throw httpError(400, 'Visibilité de scène invalide');
  if (visibility === 'private' && !ownerId) throw httpError(400, 'Une scène privée doit avoir un propriétaire');
  return mutateRoom(roomId, (state) => {
    const scene = normalizeScene({
      id: crypto.randomUUID(),
      name,
      chapter: String(payload.chapter || '').trim().slice(0, 120),
      visibility,
      ownerId: visibility === 'private' ? ownerId : null,
      board: createEmptyBoard(),
      elements: [],
    }, state.scenes.length);
    state.scenes.push(scene);
    return sceneSummary(scene);
  });
}

export function updateScene(roomId, sceneId, patch = {}, editorId = null) {
  return mutateRoom(roomId, (state) => {
    const scene = getScene(state, sceneId);
    if (patch.name !== undefined) {
      const name = String(patch.name).trim().slice(0, 80);
      if (!name) throw httpError(400, 'Le nom de la scène est requis');
      scene.name = name;
    }
    if (patch.chapter !== undefined) scene.chapter = String(patch.chapter).trim().slice(0, 120);
    if (patch.visibility !== undefined) {
      if (!['public', 'private'].includes(patch.visibility)) throw httpError(400, 'Visibilité de scène invalide');
      scene.visibility = patch.visibility;
      scene.ownerId = patch.visibility === 'private' ? editorId || scene.ownerId : null;
      if (patch.visibility === 'private' && !scene.ownerId) throw httpError(400, 'Une scène privée doit avoir un propriétaire');
      // Une scène privée ne peut pas rester la scène active globale.
      if (scene.visibility === 'private' && state.activeSceneId === scene.id) {
        state.activeSceneId = state.scenes.find((entry) => entry.id !== scene.id && entry.visibility === 'public')?.id || null;
      }
    }
    scene.updatedAt = new Date().toISOString();
    return sceneSummary(scene);
  });
}

export function activateScene(roomId, sceneId) {
  return mutateRoom(roomId, (state) => {
    const scene = getScene(state, sceneId);
    if (scene.visibility !== 'public') {
      throw httpError(400, 'Rendez la scène visible avant de déplacer tous les joueurs');
    }
    state.activeSceneId = scene.id;
    return sceneSummary(scene);
  });
}

// --- Données partagées par toute la campagne ---------------------------------

export function addMessage(roomId, message) {
  return mutateRoom(roomId, (state) => {
    const item = { ...message, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    state.messages = [...state.messages.slice(-99), item];
    return clone(item);
  });
}

export function addRoll(roomId, roll) {
  return mutateRoom(roomId, (state) => {
    const item = { ...roll, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    state.rolls = [...state.rolls.slice(-49), item];
    return clone(item);
  });
}

export function updateCharacter(roomId, characterId, patch) {
  return mutateRoom(roomId, (state) => {
    const index = state.characters.findIndex((entry) => entry.id === characterId);
    if (index === -1) throw httpError(404, 'Personnage introuvable');
    const previous = state.characters[index];
    state.characters[index] = { ...previous, ...patch, id: previous.id, stats: { ...previous.stats, ...(patch.stats || {}) } };
    return clone(state.characters[index]);
  });
}

// --- Blocs-notes collaboratifs du journal -----------------------------------

export function upsertNote(roomId, payload = {}, author = 'Aventurier') {
  const title = String(payload.title || '').trim().slice(0, 120);
  const content = String(payload.content || '').slice(0, 20000);
  if (!title && !content.trim()) throw httpError(400, 'La note ne peut pas être vide');
  return mutateRoom(roomId, (state) => {
    const now = new Date().toISOString();
    const index = payload.id ? state.notes.findIndex((entry) => entry.id === payload.id) : -1;
    if (index === -1) {
      const item = {
        id: crypto.randomUUID(),
        title: title || 'Sans titre',
        content,
        author: String(payload.author || author).trim().slice(0, 60) || 'Aventurier',
        createdAt: now,
        updatedAt: now,
      };
      state.notes = [...state.notes, item];
      return clone(item);
    }
    const previous = state.notes[index];
    const item = { ...previous, title: title || 'Sans titre', content, updatedAt: now };
    state.notes[index] = item;
    return clone(item);
  });
}

export function deleteNote(roomId, noteId) {
  return mutateRoom(roomId, (state) => {
    const exists = state.notes.some((entry) => entry.id === noteId);
    if (!exists) throw httpError(404, 'Note introuvable');
    state.notes = state.notes.filter((entry) => entry.id !== noteId);
    return { id: noteId };
  });
}
