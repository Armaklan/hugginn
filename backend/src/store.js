import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSeedRoom, DEFAULT_ROOM_ID } from './seed.js';
import { expandBoardForElement, expandBoardForElements, normalizeBoard } from './geometry.js';

const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
export const DATA_DIR = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
const rooms = new Map();
const saveTimers = new Map();
fs.mkdirSync(DATA_DIR, { recursive: true });

function safeRoomId(roomId = DEFAULT_ROOM_ID) {
  const id = String(roomId);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    const error = new Error('Identifiant de salle invalide');
    error.status = 400;
    throw error;
  }
  return id;
}

function roomFile(roomId) {
  return path.join(DATA_DIR, `${safeRoomId(roomId)}.json`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeRoom(state) {
  state.board = normalizeBoard(state.board);
  state.elements = Array.isArray(state.elements) ? state.elements : [];
  // Les anciennes salles n’ont pas de bornes : on les reconstruit sans limite fixe.
  state.board = expandBoardForElements(state.board, state.elements, 0);
  return state;
}

export function getRoom(roomId = DEFAULT_ROOM_ID) {
  const id = safeRoomId(roomId);
  if (rooms.has(id)) return clone(rooms.get(id));
  let state;
  try {
    state = JSON.parse(fs.readFileSync(roomFile(id), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`Lecture de ${id}:`, error.message);
    state = createSeedRoom(id);
  }
  rooms.set(id, normalizeRoom(state));
  return clone(state);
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
  normalizeRoom(current);
  const result = mutation(current);
  current.revision = (current.revision || 0) + 1;
  current.updatedAt = new Date().toISOString();
  scheduleSave(id);
  return result === undefined ? clone(current) : result;
}

export function flush() {
  for (const [roomId, timer] of saveTimers) {
    clearTimeout(timer);
    try { persist(roomId); } catch (error) { console.error(error); }
    saveTimers.delete(roomId);
  }
}

export function addElement(roomId, element) {
  return mutateRoom(roomId, (state) => {
    const item = { ...element, id: element.id || crypto.randomUUID(), z: element.z ?? state.elements.length + 1 };
    state.elements = [...state.elements.filter((entry) => entry.id !== item.id), item];
    state.board = expandBoardForElement(state.board, item);
    return clone(item);
  });
}

export function updateElement(roomId, elementId, patch) {
  return mutateRoom(roomId, (state) => {
    const index = state.elements.findIndex((entry) => entry.id === elementId);
    if (index === -1) { const error = new Error('Élément introuvable'); error.status = 404; throw error; }
    const previous = state.elements[index];
    const item = { ...previous, ...patch, id: previous.id, data: { ...previous.data, ...(patch.data || {}) } };
    state.elements[index] = item;
    state.board = expandBoardForElement(state.board, item);
    return clone(item);
  });
}

export function deleteElement(roomId, elementId) {
  return mutateRoom(roomId, (state) => {
    const exists = state.elements.some((entry) => entry.id === elementId);
    if (!exists) { const error = new Error('Élément introuvable'); error.status = 404; throw error; }
    state.elements = state.elements.filter((entry) => entry.id !== elementId);
    return { id: elementId };
  });
}

export function updateBoard(roomId, patch) {
  return mutateRoom(roomId, (state) => {
    state.board = normalizeBoard({
      ...state.board,
      ...patch,
      bounds: { ...state.board.bounds, ...(patch.bounds || {}) },
    });
    return clone(state.board);
  });
}

export function replaceElements(roomId, elements) {
  if (!Array.isArray(elements)) { const error = new Error('elements doit être un tableau'); error.status = 400; throw error; }
  return mutateRoom(roomId, (state) => {
    state.elements = clone(elements);
    state.board = expandBoardForElements(state.board, state.elements);
    return clone(state.elements);
  });
}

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
    if (index === -1) { const error = new Error('Personnage introuvable'); error.status = 404; throw error; }
    const previous = state.characters[index];
    state.characters[index] = { ...previous, ...patch, id: previous.id, stats: { ...previous.stats, ...(patch.stats || {}) } };
    return clone(state.characters[index]);
  });
}
