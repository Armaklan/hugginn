import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSeedRoom, createEmptyRoom, DEFAULT_ROOM_ID } from './seed.js';
import { expandBoardForElements, makeEndpointResolver, normalizeBackgroundColor, normalizeBoard } from './geometry.js';
import {
  collectAttachedLinkIds,
  computeLinkGeometry,
  LINK_DEFAULT_COLOR,
  LINK_DEFAULT_CURVE,
  LINK_DEFAULT_FONT_SIZE,
  LINK_DEFAULT_STROKE_WIDTH,
  LINK_MAX_CURVE,
} from '../../shared/linkGeometry.js';
import {
  clone, createEmptyBoard, getScene, httpError, musicTrackSummary, normalizeRoom, normalizeScene,
  projectRoom, sceneSummary, canAccessNote,
} from './roomModel.js';
import { migrateImageDataUrls } from './uploads.js';
import {
  createInitialValues, getHiddenElementIds, getSheetSummary, migrateSheetValues,
  normalizeActiveStates, validateSheetSchema, validateSheetValues,
} from '../../shared/characterSheet.js';
import { isThemeId, isThemeBaseKey, isHexColor, normalizeThemeId, sanitizeThemeCustom } from '../../shared/themes.js';
import { validateDiceSystemList } from '../../shared/diceSystems.js';

const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
export const DATA_DIR = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
const rooms = new Map();
const saveTimers = new Map();
fs.mkdirSync(DATA_DIR, { recursive: true });

// Catalogue de templates injecté par index.js : auth.js importe store.js (pour
// DATA_DIR), donc store.js ne peut pas importer auth.js sans cycle. Le provider
// retourne le template avec son schéma validé, ou null s'il est absent/invalide.
let templateCatalogProvider = null;
export function setTemplateCatalogProvider(provider) {
  templateCatalogProvider = typeof provider === 'function' ? provider : null;
}

function getCatalogTemplate(templateId) {
  if (!templateCatalogProvider || !templateId) return null;
  try { return templateCatalogProvider(String(templateId)); } catch { return null; }
}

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
  if (rooms.has(id)) {
    // Migre les fiches dont le template du catalogue a été mis à jour.
    migrateRoomCharacters(id);
    return clone(rooms.get(id));
  }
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
  // Migration des images data URL vers des fichiers disque (URL standard dans
  // le JSON) : allège le fichier et les diffusions temps réel.
  const imagesMigrated = migrateImageDataUrls(DATA_DIR, id, rooms.get(id)) > 0;
  migrateRoomCharacters(id); // persiste via mutateRoom si une fiche a migré
  if (migrated || imagesMigrated) scheduleSave(id);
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
  // Une data URL d'image qui entrerait par une mutation (ancien client, champ
  // image collé) est extraite vers le disque : le JSON ne la conserve pas.
  migrateImageDataUrls(DATA_DIR, id, draft);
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

// --- Migration des fiches lors d'une mise à jour de template -----------------

/** Stringify à clés triées : compare des schémas sans tenir compte de l'ordre des clés. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Migre une fiche dynamique vers la version courante de son template si le
 * catalogue a évolué : nouveau snapshot, valeurs migrées (les valeurs
 * compatibles sont conservées, les autres retombent sur leurs défauts) et
 * résumé recalculé. Retourne la fiche inchangée si le template est absent du
 * catalogue, invalide, ou si son schéma est identique au snapshot.
 */
function migrateCharacter(character) {
  if (!character?.sheet || !character.templateId) return { character, migrated: false };
  const catalog = getCatalogTemplate(character.templateId);
  if (!catalog?.schema) return { character, migrated: false };
  if (stableStringify(catalog.schema) === stableStringify(character.sheet)) return { character, migrated: false };
  const migrated = syncDynamicSummary({
    ...character,
    templateName: String(catalog.name || catalog.schema.name).slice(0, 80),
    sheet: catalog.schema,
    values: migrateSheetValues(character.values, catalog.schema),
    // Les états actifs qui n'existent plus dans le nouveau template sont retirés.
    states: normalizeActiveStates(catalog.schema, character.states, { strict: false }),
  });
  return { character: migrated, migrated: true };
}

/**
 * Applique la migration de template aux fiches d'une salle déjà chargée en
 * mémoire. Sans effet (ni revision ni sauvegarde) si rien n'a changé.
 */
function migrateRoomCharacters(roomId) {
  const state = rooms.get(roomId);
  if (!state || !templateCatalogProvider || !Array.isArray(state.characters)) return false;
  const stale = state.characters.some((character) => {
    if (!character.sheet || !character.templateId) return false;
    const catalog = getCatalogTemplate(character.templateId);
    return Boolean(catalog?.schema) && stableStringify(catalog.schema) !== stableStringify(character.sheet);
  });
  if (!stale) return false;
  mutateRoom(roomId, (draft) => {
    draft.characters = draft.characters.map((character) => migrateCharacter(character).character);
  });
  return true;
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

const CARD_COLOR_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const CARD_NOTE_ID_PATTERN = /^[a-zA-Z0-9-]{1,64}$/;
const GEOMETRY_FIELDS = ['x', 'y', 'width', 'height', 'rotation'];
const LOCKED_MESSAGE = 'Cet élément est verrouillé : déverrouillez-le pour modifier sa position';

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Assainit les données d'un élément carte sans toucher aux autres champs. */
function sanitizeCardData(data) {
  const sanitized = data && typeof data === 'object' && !Array.isArray(data) ? { ...data } : {};
  if (hasOwn(sanitized, 'color') && (typeof sanitized.color !== 'string' || !CARD_COLOR_PATTERN.test(sanitized.color))) {
    delete sanitized.color;
  }
  if (hasOwn(sanitized, 'tags')) {
    sanitized.tags = Array.isArray(sanitized.tags)
      ? sanitized.tags.map((tag) => String(tag).trim().slice(0, 30)).filter(Boolean).slice(0, 8)
      : [];
  }
  if (hasOwn(sanitized, 'noteId') && (typeof sanitized.noteId !== 'string' || !CARD_NOTE_ID_PATTERN.test(sanitized.noteId))) {
    delete sanitized.noteId;
  }
  if (hasOwn(sanitized, 'label')) sanitized.label = String(sanitized.label).slice(0, 80);
  return sanitized;
}

/**
 * Garantit qu'un élément carte référence une note de kind 'card' : réutilise
 * la note demandée si c'en est bien une, sinon en crée une nouvelle (jamais
 * de réutilisation d'une note de journal, jamais de doublon d'id).
 */
function ensureCardNote(state, item, author) {
  const requestedId = item.data?.noteId;
  const existing = requestedId ? state.notes.find((note) => note.id === requestedId) : null;
  let note = existing && existing.kind === 'card' ? existing : null;
  if (!note) {
    const now = new Date().toISOString();
    const id = requestedId && CARD_NOTE_ID_PATTERN.test(String(requestedId)) && !existing
      ? String(requestedId)
      : crypto.randomUUID();
    note = {
      id,
      title: String(item.data?.label ?? '').trim().slice(0, 120) || 'Nouvelle carte',
      content: '',
      author: String(author).trim().slice(0, 60) || 'Aventurier',
      kind: 'card',
      createdAt: now,
      updatedAt: now,
    };
    state.notes = [...state.notes, note];
  }
  item.data = { ...item.data, noteId: note.id, label: note.title };
  return item;
}

/**
 * Assainit les données d'un lien : extrémités existantes dans la scène,
 * distinctes et non-liens, puis champs optionnels bornés. Reçoit les données
 * déjà fusionnées (création ou patch) et retourne une copie normalisée.
 */
function sanitizeLinkData(data, scene, selfId) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const elementsById = new Map(scene.elements.map((entry) => [entry.id, entry]));
  const endpoint = (value, role) => {
    const id = typeof value === 'string' ? value.trim() : '';
    const target = id ? elementsById.get(id) : null;
    if (!target || target.id === selfId || target.type === 'link') {
      throw httpError(400, `Extrémité ${role} du lien invalide : élément existant requis`);
    }
    return target.id;
  };
  const from = endpoint(source.from, 'source');
  const to = endpoint(source.to, 'cible');
  if (from === to) throw httpError(400, 'Un lien doit relier deux éléments distincts');
  const sanitized = { ...source, from, to };
  sanitized.color = typeof source.color === 'string' && CARD_COLOR_PATTERN.test(source.color) ? source.color : LINK_DEFAULT_COLOR;
  sanitized.strokeWidth = Math.min(12, Math.max(1, Number.isFinite(source.strokeWidth) ? source.strokeWidth : LINK_DEFAULT_STROKE_WIDTH));
  sanitized.curve = Math.min(LINK_MAX_CURVE, Math.max(-LINK_MAX_CURVE, Number.isFinite(source.curve) ? source.curve : LINK_DEFAULT_CURVE));
  sanitized.fontSize = Math.min(48, Math.max(8, Number.isFinite(source.fontSize) ? source.fontSize : LINK_DEFAULT_FONT_SIZE));
  sanitized.arrowFrom = source.arrowFrom === true;
  sanitized.arrowTo = source.arrowTo === true;
  sanitized.dashed = source.dashed === true;
  sanitized.label = typeof source.label === 'string' ? source.label.trim().slice(0, 120) : '';
  return sanitized;
}

/** Recible le rectangle stocké d'un lien sur sa géométrie courante (repli
 * des bornes quand aucun résolveur n'est disponible, ex. API externe). */
function refreshLinkRect(link, scene) {
  const geometry = computeLinkGeometry(link, makeEndpointResolver(scene.elements));
  if (!geometry) return;
  link.x = geometry.bounds.minX;
  link.y = geometry.bounds.minY;
  link.width = Math.max(1, geometry.bounds.maxX - geometry.bounds.minX);
  link.height = Math.max(1, geometry.bounds.maxY - geometry.bounds.minY);
}

/** Réactualise les rectangles stockés de tous les liens de la scène. */
function refreshSceneLinkRects(scene) {
  for (const element of scene.elements) {
    if (element && element.type === 'link') refreshLinkRect(element, scene);
  }
}

/** Retire les liens dont une extrémité a disparu ou est invalide.
 * Retourne les ids supprimés. */
function pruneOrphanLinks(scene) {
  const byId = new Map(scene.elements.map((entry) => [entry.id, entry]));
  const removed = [];
  scene.elements = scene.elements.filter((element) => {
    if (!element || element.type !== 'link') return true;
    const from = byId.get(element.data?.from);
    const to = byId.get(element.data?.to);
    const valid = from && to && from.id !== to.id && from.type !== 'link' && to.type !== 'link';
    if (!valid) removed.push(element.id);
    return valid;
  });
  return removed;
}

/** Vrai si le patch modifie réellement la géométrie de l'élément. */
function patchChangesGeometry(previous, patch) {
  for (const field of GEOMETRY_FIELDS) {
    if (hasOwn(patch, field) && patch[field] !== previous[field]) return true;
  }
  if (patch.data && typeof patch.data === 'object' && hasOwn(patch.data, 'points')) {
    return JSON.stringify(patch.data.points) !== JSON.stringify(previous.data?.points);
  }
  return false;
}

/**
 * Sémantique de patch partagée par updateElement et patchElements : enforcement
 * du verrou de position, fusion des données, groupId null -> suppression de la
 * clé, traitement des cartes (sanitisation du patch puis synchronisation du
 * titre de la note liée lorsque le label change) et des liens (données
 * fusionnées puis assainies : extrémités toujours valides).
 */
function applyElementPatch(state, scene, previous, patch) {
  if (previous.locked === true && patch.locked !== false && patchChangesGeometry(previous, patch)) {
    throw httpError(403, LOCKED_MESSAGE);
  }
  let item;
  if (previous.type === 'link') {
    const patchData = patch.data && typeof patch.data === 'object' && !Array.isArray(patch.data) ? patch.data : {};
    item = { ...previous, ...patch, id: previous.id, data: sanitizeLinkData({ ...previous.data, ...patchData }, scene, previous.id) };
  } else {
    // La sanitisation précède la fusion : une valeur invalide dans le patch ne
    // détruit pas la valeur précédente valide de la carte.
    const patchData = previous.type === 'card' ? sanitizeCardData(patch.data) : patch.data;
    item = { ...previous, ...patch, id: previous.id, data: { ...previous.data, ...(patchData || {}) } };
  }
  if (patch.groupId === null) delete item.groupId;
  if (item.type === 'card' && patch.data && typeof patch.data === 'object' && hasOwn(patch.data, 'label')) {
    const note = state.notes.find((entry) => entry.id === item.data?.noteId && entry.kind === 'card');
    if (note) {
      note.title = String(item.data.label ?? '').trim().slice(0, 120) || 'Sans titre';
      note.updatedAt = new Date().toISOString();
    }
  }
  return item;
}

export function addElement(roomId, element, sceneId = null, author = 'Aventurier') {
  return mutateScene(roomId, sceneId, (state, scene) => {
    const item = { ...element, id: element.id || crypto.randomUUID(), z: element.z ?? scene.elements.length + 1 };
    if (item.type === 'card') {
      item.data = sanitizeCardData(item.data);
      ensureCardNote(state, item, author);
    }
    if (item.type === 'link') {
      item.data = sanitizeLinkData(item.data, scene, item.id);
    }
    scene.elements = [...scene.elements.filter((entry) => entry.id !== item.id), item];
    // Les bornes suivent toute la scène : un lien est borné par ses extrémités
    // courantes, et déplacer une extrémité déplace la géométrie du lien.
    refreshSceneLinkRects(scene);
    scene.board = expandBoardForElements(scene.board, scene.elements);
    return clone(item);
  });
}

export function updateElement(roomId, elementId, patch, sceneId = null) {
  return mutateScene(roomId, sceneId, (state, scene) => {
    const index = scene.elements.findIndex((entry) => entry.id === elementId);
    if (index === -1) throw httpError(404, 'Élément introuvable');
    const item = applyElementPatch(state, scene, scene.elements[index], patch);
    scene.elements[index] = item;
    refreshSceneLinkRects(scene);
    scene.board = expandBoardForElements(scene.board, scene.elements);
    return clone(item);
  });
}

/** Applique un lot de patchs en une seule mutation (une seule revision). */
export function patchElements(roomId, patches, sceneId = null) {
  if (!Array.isArray(patches)) throw httpError(400, 'patches doit être un tableau');
  return mutateScene(roomId, sceneId, (state, scene) => {
    const updated = [];
    for (const entry of patches.slice(0, 500)) {
      if (!entry || typeof entry !== 'object') continue;
      const { id, patch } = entry;
      if (typeof id !== 'string' || !patch || typeof patch !== 'object' || Array.isArray(patch)) continue;
      const index = scene.elements.findIndex((item) => item.id === id);
      if (index === -1) continue;
      const item = applyElementPatch(state, scene, scene.elements[index], patch);
      scene.elements[index] = item;
      updated.push(item);
    }
    refreshSceneLinkRects(scene);
    scene.board = expandBoardForElements(scene.board, scene.elements);
    return updated;
  });
}

export function deleteElement(roomId, elementId, sceneId = null) {
  return mutateScene(roomId, sceneId, (state, scene) => {
    const element = scene.elements.find((entry) => entry.id === elementId);
    if (!element) throw httpError(404, 'Élément introuvable');
    // Suppression en cascade : les liens attachés à l'élément partent avec lui.
    const attachedLinkIds = collectAttachedLinkIds(scene.elements, [elementId]);
    scene.elements = scene.elements.filter((entry) => entry.id !== elementId && !attachedLinkIds.includes(entry.id));
    const result = { id: elementId };
    if (attachedLinkIds.length) result.deletedLinkIds = attachedLinkIds;
    if (element.type === 'card' && element.data?.noteId) {
      const note = state.notes.find((entry) => entry.id === element.data.noteId && entry.kind === 'card');
      if (note) {
        state.notes = state.notes.filter((entry) => entry.id !== note.id);
        result.deletedNoteId = note.id;
      }
    }
    return result;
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
    const previousById = new Map(
      scene.elements.filter((entry) => entry && typeof entry === 'object').map((entry) => [entry.id, entry]),
    );
    scene.elements = elements
      .filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
      .map((entry) => {
        const item = clone(entry);
        const previous = previousById.get(item.id);
        // Un élément verrouillé conserve silencieusement sa géométrie précédente.
        if (previous && previous.locked === true && item.locked !== false) {
          for (const field of GEOMETRY_FIELDS) item[field] = previous[field];
          if (previous.type === 'draw' && Array.isArray(previous.data?.points)) {
            item.data = { ...item.data, points: clone(previous.data.points) };
          }
        }
        return item;
      });
    // Ramasse-miettes des liens : une extrémité disparue emporte le lien.
    const deletedLinkIds = pruneOrphanLinks(scene);
    refreshSceneLinkRects(scene);
    scene.board = expandBoardForElements(scene.board, scene.elements);
    // Ramasse-miettes : une note carte n'est conservée que si un élément carte
    // la référence dans au moins une scène de la campagne.
    const referencedNoteIds = new Set();
    for (const entry of state.scenes) {
      for (const element of entry.elements || []) {
        if (element && element.type === 'card' && element.data?.noteId) referencedNoteIds.add(element.data.noteId);
      }
    }
    const deletedNoteIds = [];
    state.notes = state.notes.filter((note) => {
      if (note.kind === 'card' && !referencedNoteIds.has(note.id)) {
        deletedNoteIds.push(note.id);
        return false;
      }
      return true;
    });
    return { elements: clone(scene.elements), deletedNoteIds, ...(deletedLinkIds.length ? { deletedLinkIds } : {}) };
  });
}

// --- Gestion des scènes ------------------------------------------------------

export function createScene(roomId, payload = {}, ownerId = null) {
  const name = String(payload.name || '').trim().slice(0, 80);
  if (!name) throw httpError(400, 'Le nom de la scène est requis');
  const visibility = payload.visibility || 'public';
  if (!['public', 'private'].includes(visibility)) throw httpError(400, 'Visibilité de scène invalide');
  if (visibility === 'private' && !ownerId) throw httpError(400, 'Une scène privée doit avoir un propriétaire');
  let backgroundColor;
  if (payload.backgroundColor !== undefined) {
    backgroundColor = normalizeBackgroundColor(payload.backgroundColor);
    if (backgroundColor === null) throw httpError(400, 'Couleur de fond invalide (hex #rgb ou #rrggbb, ou vide pour le thème)');
  }
  return mutateRoom(roomId, (state) => {
    const scene = normalizeScene({
      id: crypto.randomUUID(),
      name,
      chapter: String(payload.chapter || '').trim().slice(0, 120),
      visibility,
      ownerId: visibility === 'private' ? ownerId : null,
      board: { ...createEmptyBoard(), ...(backgroundColor !== undefined ? { backgroundColor } : {}) },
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
    if (patch.backgroundColor !== undefined) {
      const backgroundColor = normalizeBackgroundColor(patch.backgroundColor);
      if (backgroundColor === null) throw httpError(400, 'Couleur de fond invalide (hex #rgb ou #rrggbb, ou vide pour le thème)');
      scene.board = normalizeBoard({ ...scene.board, backgroundColor });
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

export function deleteScene(roomId, sceneId) {
  return mutateRoom(roomId, (state) => {
    const scene = state.scenes.find((entry) => entry.id === sceneId);
    if (!scene) throw httpError(404, 'Scène introuvable');
    if (state.scenes.length <= 1) {
      throw httpError(400, 'Impossible de supprimer la dernière scène de la campagne');
    }
    state.scenes = state.scenes.filter((entry) => entry.id !== sceneId);
    // La scène active supprimée est remplacée par une scène publique restante,
    // comme lorsqu'une scène active devient privée (updateScene).
    if (state.activeSceneId === sceneId) {
      state.activeSceneId = state.scenes.find((entry) => entry.visibility === 'public')?.id || null;
    }
    // Ramasse-miettes : une note carte n'est conservée que si un élément carte
    // la référence dans une scène restante (même règle que replaceElements).
    const referencedNoteIds = new Set();
    for (const entry of state.scenes) {
      for (const element of entry.elements || []) {
        if (element && element.type === 'card' && element.data?.noteId) referencedNoteIds.add(element.data.noteId);
      }
    }
    const deletedNoteIds = [];
    state.notes = state.notes.filter((note) => {
      if (note.kind === 'card' && !referencedNoteIds.has(note.id)) {
        deletedNoteIds.push(note.id);
        return false;
      }
      return true;
    });
    return { id: sceneId, deletedNoteIds, activeSceneId: state.activeSceneId };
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

// Avatar : data URL d'image raster (≤ ~2 Mo encodé) ou chemin /avatars/ existant.
const AVATAR_DATA_URL_PATTERN = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/;
const AVATAR_PATH_PATTERN = /^\/avatars\/[A-Za-z0-9._-]{1,120}$/;
const AVATAR_MAX_LENGTH = 3_000_000;

function validateAvatarPatch(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > AVATAR_MAX_LENGTH) {
    throw httpError(400, 'Avatar invalide : image de 2 Mo maximum attendue');
  }
  if (!AVATAR_DATA_URL_PATTERN.test(value) && !AVATAR_PATH_PATTERN.test(value)) {
    throw httpError(400, 'Avatar invalide : format PNG, JPEG, WebP ou GIF attendu');
  }
  return value;
}

function syncDynamicSummary(character) {
  const summary = getSheetSummary(character.sheet, character.values, character.states);
  return {
    ...character,
    name: character.sheet.summary?.name ? summary.name : character.name,
    class: character.sheet.summary?.subtitle ? summary.subtitle : (character.class || character.sheet.name),
    level: summary.level,
    hp: summary.hp,
    maxHp: summary.maxHp,
  };
}

export function createCharacter(roomId, template, payload = {}) {
  const schema = validateSheetSchema(template.schema);
  const initial = createInitialValues(schema);
  const requestedName = String(payload.name || '').trim().slice(0, 80);
  if (requestedName && schema.summary?.name) initial[schema.summary.name] = requestedName;
  const values = validateSheetValues(schema, initial, { enforceRequired: false });
  const character = {
    id: crypto.randomUUID(),
    name: requestedName || schema.name,
    class: schema.name,
    level: 0,
    player: String(payload.player || 'Aventurier').trim().slice(0, 60) || 'Aventurier',
    ownerId: payload.ownerId ? String(payload.ownerId) : null,
    avatar: '/avatars/lyra.svg',
    color: '#d7b46a',
    hp: 0,
    maxHp: 0,
    status: 'Prêt',
    stats: {},
    templateId: String(template.id),
    templateName: String(template.name || schema.name).slice(0, 80),
    sheet: schema,
    values,
    states: [],
  };
  return mutateRoom(roomId, (state) => {
    const created = syncDynamicSummary(character);
    state.characters.push(created);
    return clone(created);
  });
}

export function updateCharacter(roomId, characterId, patch, { user = null, isGm = false } = {}) {
  return mutateRoom(roomId, (state) => {
    const index = state.characters.findIndex((entry) => entry.id === characterId);
    if (index === -1) throw httpError(404, 'Personnage introuvable');
    const previous = state.characters[index];
    const isOwner = Boolean(user && previous.ownerId && previous.ownerId === user.id);
    if (!isGm && !isOwner) {
      throw httpError(403, 'Vous ne pouvez modifier que les personnages qui vous sont associés');
    }
    if (previous.sheet) {
      // Migre d'abord la fiche si le template du catalogue a évolué depuis sa
      // création : le patch est alors validé contre le nouveau schéma.
      const { character: current } = migrateCharacter(previous);
      const schema = validateSheetSchema(current.sheet);
      if (!isGm && patch.values && typeof patch.values === 'object') {
        const hidden = getHiddenElementIds(schema);
        if (Object.keys(patch.values).some((id) => hidden.has(id))) {
          throw httpError(403, 'Certaines valeurs sont réservées au Maître du jeu');
        }
      }
      // États actifs : liste complète validée contre le schéma. Comme les
      // valeurs, ils sont modifiables par toute personne ayant le droit
      // d'éditer la fiche (propriétaire ou admin), sans règle spécifique.
      let states = Array.isArray(current.states) ? current.states : [];
      if (patch.states !== undefined) {
        states = normalizeActiveStates(schema, patch.states);
      }
      const values = validateSheetValues(schema, patch.values === undefined ? {} : patch.values, { base: current.values });
      const updated = {
        ...current,
        values,
        states,
        status: patch.status === undefined ? current.status : String(patch.status).trim().slice(0, 80),
        ...(patch.avatar !== undefined ? { avatar: validateAvatarPatch(patch.avatar) } : {}),
      };
      // La structure, l'identité du template et les résumés sont recalculés par
      // le serveur : un client ne peut pas les remplacer dans le patch.
      state.characters[index] = syncDynamicSummary(updated);
    } else {
      // Compatibilité avec les fiches historiques à stats numériques. Les champs
      // réservés aux snapshots dynamiques ne peuvent pas y être injectés.
      const { sheet, values, templateId, templateName, ownerId, canEdit, states, ...legacyPatch } = patch;
      if (legacyPatch.avatar !== undefined) legacyPatch.avatar = validateAvatarPatch(legacyPatch.avatar);
      state.characters[index] = { ...previous, ...legacyPatch, id: previous.id, stats: { ...previous.stats, ...(patch.stats || {}) } };
    }
    return clone(state.characters[index]);
  });
}

export function assignCharacterOwner(roomId, characterId, ownerId, playerName, { user = null, isGm = false } = {}) {
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  const normalizedOwnerId = ownerId === null ? null : String(ownerId || '').trim();
  if (ownerId !== null && !normalizedOwnerId) throw httpError(400, 'Joueur associé invalide');
  return mutateRoom(roomId, (state) => {
    const index = state.characters.findIndex((entry) => entry.id === characterId);
    if (index === -1) throw httpError(404, 'Personnage introuvable');
    const { character } = migrateCharacter(state.characters[index]);
    character.ownerId = normalizedOwnerId;
    character.player = normalizedOwnerId ? String(playerName || 'Joueur').trim().slice(0, 60) : 'Non associé';
    state.characters[index] = character;
    return clone(character);
  });
}

export function deleteCharacter(roomId, characterId, { user = null, isGm = false } = {}) {
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  return mutateRoom(roomId, (state) => {
    const index = state.characters.findIndex((entry) => entry.id === characterId);
    if (index === -1) throw httpError(404, 'Personnage introuvable');
    state.characters = state.characters.filter((entry) => entry.id !== characterId);
    // Le personnage supprimé quitte aussi ses dossiers.
    state.characterFolders = state.characterFolders.map((folder) => folder.itemIds.includes(characterId)
      ? { ...folder, itemIds: folder.itemIds.filter((id) => id !== characterId), updatedAt: new Date().toISOString() }
      : folder);
    return { id: characterId };
  });
}

// --- Blocs-notes collaboratifs du journal -----------------------------------

export function getNote(roomId, noteId) {
  const state = getRoom(roomId);
  const note = state.notes.find((entry) => entry.id === noteId);
  if (!note) throw httpError(404, 'Note introuvable');
  return note;
}

/** Persiste l'état binaire Yjs d'une note (édition collaborative Crepe). */
export function setNoteYjsState(roomId, noteId, yjsState) {
  return mutateRoom(roomId, (state) => {
    const note = state.notes.find((entry) => entry.id === noteId);
    if (!note) throw httpError(404, 'Note introuvable');
    note.yjsState = String(yjsState || '');
    return clone(note);
  });
}

/**
 * Crée ou met à jour un bloc-note du journal. La visibilité (public/privé) et
 * la liste des joueurs autorisés sont réservées au MJ ; écrire dans un journal
 * privé sans y avoir accès répond 404, comme une note inexistante, pour ne pas
 * révéler son existence. La validation des membres de `allowedUserIds` est
 * faite côté routes (elles connaissent la campagne).
 */
export function upsertNote(roomId, payload = {}, author = 'Aventurier', { user = null, isGm = false, fullAccess = false } = {}) {
  const hasVisibility = hasOwn(payload, 'visibility') || hasOwn(payload, 'allowedUserIds');
  if (hasVisibility && !isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  // Un patch de visibilité seul (sans titre ni contenu) conserve les valeurs
  // existantes ; dès que titre ou contenu est fourni, la note ne peut pas
  // être entièrement vide.
  const providesContent = hasOwn(payload, 'title') || hasOwn(payload, 'content');
  const title = String(payload.title || '').trim().slice(0, 120);
  const content = String(payload.content || '').slice(0, 100000);
  if (providesContent && !title && !content.trim()) throw httpError(400, 'La note ne peut pas être vide');
  return mutateRoom(roomId, (state) => {
    const now = new Date().toISOString();
    const index = payload.id ? state.notes.findIndex((entry) => entry.id === payload.id) : -1;
    if (index === -1) {
      if (!title && !content.trim()) throw httpError(400, 'La note ne peut pas être vide');
      const item = {
        id: crypto.randomUUID(),
        title: title || 'Sans titre',
        content,
        author: String(payload.author || author).trim().slice(0, 60) || 'Aventurier',
        visibility: payload.visibility === 'private' ? 'private' : 'public',
        allowedUserIds: Array.isArray(payload.allowedUserIds) ? payload.allowedUserIds.map((id) => String(id)) : [],
        createdAt: now,
        updatedAt: now,
      };
      state.notes = [...state.notes, item];
      return clone(item);
    }
    const previous = state.notes[index];
    if (!canAccessNote(user, previous, fullAccess, isGm)) throw httpError(404, 'Note introuvable');
    const item = { ...previous, updatedAt: now };
    if (providesContent) {
      item.title = title || 'Sans titre';
      item.content = content;
    }
    if (hasOwn(payload, 'visibility')) item.visibility = payload.visibility === 'private' ? 'private' : 'public';
    if (hasOwn(payload, 'allowedUserIds')) {
      item.allowedUserIds = Array.isArray(payload.allowedUserIds) ? payload.allowedUserIds.map((id) => String(id)) : [];
    }
    state.notes[index] = item;
    return clone(item);
  });
}

/**
 * Importe plusieurs journals en une seule mutation. Pour une archive, le
 * dossier et toutes ses notes sont créés ensemble : une erreur ne laisse ni
 * dossier vide ni import partiel dans la salle. La création d'un dossier reste
 * réservée au MJ, comme les autres dossiers de campagne.
 */
export function importJournalNotes(roomId, { folderName = null, notes = [] } = {}, { author = 'Aventurier', isGm = false } = {}) {
  const hasFolder = folderName !== null && folderName !== undefined;
  if (hasFolder && !isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  if (!Array.isArray(notes) || notes.length === 0) throw httpError(400, 'Aucun journal Markdown à importer');
  const cleanedNotes = notes.map((entry) => {
    const title = String(entry?.title || '').trim().slice(0, 120);
    const content = String(entry?.content || '');
    if (content.length > 100000) throw httpError(400, 'Un journal Markdown ne peut pas dépasser 100 000 caractères');
    if (!title && !content.trim()) throw httpError(400, 'La note ne peut pas être vide');
    return {
      title: title || 'Sans titre',
      content,
      author: String(entry?.author || author).trim().slice(0, 60) || 'Aventurier',
    };
  });
  const cleanedFolderName = hasFolder ? cleanFolderName(folderName) : null;
  return mutateRoom(roomId, (state) => {
    // normalizeFolders conserve au maximum 100 dossiers : refuser ici évite
    // de créer un 101e dossier qui disparaîtrait à la prochaine relecture.
    if (cleanedFolderName && state.journalFolders.length >= 100) {
      throw httpError(400, 'La campagne a atteint la limite de 100 dossiers de journal');
    }
    const now = new Date().toISOString();
    const created = cleanedNotes.map((entry) => ({
      id: crypto.randomUUID(),
      ...entry,
      visibility: 'public',
      allowedUserIds: [],
      createdAt: now,
      updatedAt: now,
    }));
    state.notes = [...state.notes, ...created];
    let folder = null;
    if (cleanedFolderName) {
      folder = {
        id: crypto.randomUUID(),
        name: cleanedFolderName,
        itemIds: created.map((note) => note.id),
        createdAt: now,
        updatedAt: now,
      };
      state.journalFolders = [...state.journalFolders, folder];
    }
    return { notes: clone(created), folder: clone(folder) };
  });
}

export function deleteNote(roomId, noteId, { user = null, isGm = false, fullAccess = false } = {}) {
  return mutateRoom(roomId, (state) => {
    const note = state.notes.find((entry) => entry.id === noteId);
    // 404 également quand la note existe mais n'est pas accessible : on ne
    // révèle pas l'existence d'un journal privé à un joueur non autorisé.
    if (!note || !canAccessNote(user, note, fullAccess, isGm)) throw httpError(404, 'Note introuvable');
    if (note.kind === 'card') {
      throw httpError(400, 'Cette note est liée à une carte : supprimez la carte depuis le tableau');
    }
    state.notes = state.notes.filter((entry) => entry.id !== noteId);
    // La note supprimée quitte aussi ses dossiers de journal.
    state.journalFolders = state.journalFolders.map((folder) => folder.itemIds.includes(noteId)
      ? { ...folder, itemIds: folder.itemIds.filter((id) => id !== noteId), updatedAt: new Date().toISOString() }
      : folder);
    return { id: noteId };
  });
}

// --- Musiques de campagne ----------------------------------------------------

// L'audio est stocké en data URL dans la salle, comme les images. Limite de
// ~10 Mo binaires (≈ 13,3 M de caractères base64) pour rester sous la limite
// JSON de 15 Mo du serveur. Seuls les types audio/* sont acceptés.
const MUSIC_DATA_URL_PATTERN = /^data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/i;
const MUSIC_MAX_DATA_URL_LENGTH = 14_000_000;

/** Valide une data URL audio et retourne son type MIME et sa charge base64. */
export function parseMusicDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length === 0 || dataUrl.length > MUSIC_MAX_DATA_URL_LENGTH) {
    throw httpError(400, 'Fichier audio invalide : 10 Mo maximum attendus');
  }
  const match = dataUrl.match(MUSIC_DATA_URL_PATTERN);
  if (!match) {
    throw httpError(400, 'Format audio invalide : un fichier MP3, OGG, WAV, M4A ou WebM est attendu');
  }
  return { mimeType: match[1].toLowerCase(), base64: match[2] };
}

/** Taille binaire approximative d'une charge base64 (pour l'affichage). */
function base64Size(base64) {
  return Math.round(base64.replace(/=+$/, '').length * 3 / 4);
}

export function addMusicTrack(roomId, payload = {}, addedBy = 'MJ') {
  const { mimeType, base64 } = parseMusicDataUrl(payload.dataUrl);
  const name = String(payload.name || '').trim().slice(0, 120);
  if (!name) throw httpError(400, 'Le nom de la musique est requis');
  return mutateRoom(roomId, (state) => {
    const track = {
      id: crypto.randomUUID(),
      name,
      mimeType,
      size: base64Size(base64),
      dataUrl: payload.dataUrl,
      addedBy: String(addedBy || 'MJ').trim().slice(0, 60) || 'MJ',
      createdAt: new Date().toISOString(),
    };
    state.musicTracks = [...state.musicTracks, track];
    return clone(musicTrackSummary(track));
  });
}

export function renameMusicTrack(roomId, trackId, name) {
  const cleaned = String(name || '').trim().slice(0, 120);
  if (!cleaned) throw httpError(400, 'Le nom de la musique est requis');
  return mutateRoom(roomId, (state) => {
    const track = state.musicTracks.find((entry) => entry.id === trackId);
    if (!track) throw httpError(404, 'Musique introuvable');
    track.name = cleaned;
    return clone(musicTrackSummary(track));
  });
}

export function deleteMusicTrack(roomId, trackId) {
  return mutateRoom(roomId, (state) => {
    const track = state.musicTracks.find((entry) => entry.id === trackId);
    if (!track) throw httpError(404, 'Musique introuvable');
    state.musicTracks = state.musicTracks.filter((entry) => entry.id !== trackId);
    // La lecture diffusée s'arrête si sa piste vient d'être supprimée.
    if (state.musicPlayback.trackId === trackId) {
      state.musicPlayback = { trackId: null, playing: false, startedAt: null, startedBy: null };
    }
    // La piste supprimée quitte aussi ses dossiers.
    state.musicFolders = state.musicFolders.map((folder) => folder.itemIds.includes(trackId)
      ? { ...folder, itemIds: folder.itemIds.filter((id) => id !== trackId), updatedAt: new Date().toISOString() }
      : folder);
    return { id: trackId };
  });
}

/** Lecture diffusée à toute la campagne : seul l'administrateur y touche (les
 * routes vérifient le rôle) ; le volume reste un réglage local de chaque client. */
export function setMusicPlayback(roomId, payload = {}, startedBy = 'MJ') {
  const playing = payload.playing === true;
  const trackId = typeof payload.trackId === 'string' && payload.trackId ? payload.trackId : null;
  return mutateRoom(roomId, (state) => {
    if (playing) {
      if (!trackId || !state.musicTracks.some((entry) => entry.id === trackId)) {
        throw httpError(404, 'Musique introuvable');
      }
      state.musicPlayback = {
        trackId,
        playing: true,
        startedAt: new Date().toISOString(),
        startedBy: String(startedBy || 'MJ').trim().slice(0, 60) || 'MJ',
      };
    } else {
      state.musicPlayback = { trackId: null, playing: false, startedAt: null, startedBy: null };
    }
    return clone(state.musicPlayback);
  });
}

/** Piste complète (data URL comprise) pour la route de streaming audio. */
export function getMusicTrackAudio(roomId, trackId) {
  const state = getRoom(roomId);
  const track = state.musicTracks.find((entry) => entry.id === trackId);
  if (!track) throw httpError(404, 'Musique introuvable');
  return track;
}

/** Thème graphique de la campagne : seul le MJ le change (les routes et le
 *  canal WebSocket vérifient le rôle), tous les clients l'appliquent.
 *  payload = { theme?, custom? } :
 *  - theme : change de thème ; la personnalisation est réinitialisée sauf si
 *    custom est fourni dans le même message ;
 *  - custom : surcharges des couleurs de base du thème courant (clés connues,
 *    hex valides, sinon 400) ; null ou {} efface la personnalisation. */
export function setRoomTheme(roomId, payload = {}) {
  const hasTheme = payload.theme !== undefined;
  const hasCustom = payload.custom !== undefined;
  if (!hasTheme && !hasCustom) throw httpError(400, 'Rien à mettre à jour (theme ou custom attendu)');
  if (hasTheme && !isThemeId(payload.theme)) throw httpError(400, 'Thème inconnu');
  if (hasCustom && payload.custom !== null && (typeof payload.custom !== 'object' || Array.isArray(payload.custom))) {
    throw httpError(400, 'Personnalisation invalide (objet clé → couleur attendu)');
  }
  if (hasCustom && payload.custom && typeof payload.custom === 'object') {
    for (const [key, value] of Object.entries(payload.custom)) {
      if (!isThemeBaseKey(key)) throw httpError(400, `Couleur de base inconnue : ${key}`);
      if (!isHexColor(value)) throw httpError(400, `Couleur invalide pour ${key} (hex #rgb ou #rrggbb)`);
    }
  }
  return mutateRoom(roomId, (state) => {
    if (hasTheme) state.theme = normalizeThemeId(payload.theme);
    if (hasCustom) state.themeCustom = sanitizeThemeCustom(payload.custom);
    else if (hasTheme) state.themeCustom = null;
    return { theme: state.theme, custom: state.themeCustom };
  });
}

// --- Systèmes de dés déclaratifs de la campagne ------------------------------
// Deux provenances : « manual » (saisis par le MJ via la route dédiée) et
// « template » (contribués par les templates de fiches associés, synchronisés
// par auth.js). En cas de collision d'identifiant, le système manuel puis le
// premier template associé l'emportent.

/** Remplace les systèmes saisis par le MJ, en conservant ceux des templates. */
export function setManualDiceSystems(roomId, systems) {
  const normalized = validateDiceSystemList(systems, 'systems');
  return mutateRoom(roomId, (state) => {
    const contributed = state.diceSystems.filter((entry) => entry.source === 'template');
    const collision = normalized.find((entry) =>
      contributed.some((other) => other.id.toLowerCase() === entry.id.toLowerCase()));
    if (collision) {
      throw httpError(400, `L'identifiant « ${collision.id} » est déjà utilisé par un template associé`);
    }
    state.diceSystems = [
      ...normalized.map((entry) => ({ ...entry, source: 'manual' })),
      ...contributed,
    ];
    return clone(state.diceSystems);
  });
}

/**
 * Remplace les systèmes contribués par les templates associés à la campagne.
 * `contributed` = [{ system, templateId, templateName }]. Appelé par auth.js
 * lors de l'association, du retrait ou de la mise à jour d'un template.
 */
export function syncTemplateDiceSystems(roomId, contributed) {
  return mutateRoom(roomId, (state) => {
    const manual = state.diceSystems.filter((entry) => entry.source !== 'template');
    const taken = new Set(manual.map((entry) => entry.id.toLowerCase()));
    const systems = [];
    for (const entry of contributed) {
      const key = String(entry.system?.id || '').toLowerCase();
      if (!key || taken.has(key)) continue;
      taken.add(key);
      systems.push({
        ...entry.system,
        source: 'template',
        sourceTemplateId: String(entry.templateId || '').slice(0, 80),
        sourceTemplateName: String(entry.templateName || '').slice(0, 80),
      });
    }
    state.diceSystems = [...manual, ...systems];
    return clone(state.diceSystems);
  });
}

// --- Dossiers de campagne (personnages et musiques) ---------------------------
// Les dossiers rangent les personnages (characterFolders) et les pistes
// (musicFolders) de la campagne : données partagées, gérées par le seul MJ.
// L'état plié/déplié n'est PAS stocké ici : c'est un réglage local de chaque
// client (frontend/src/folders.ts), comme le volume ou les layouts de panels.
// Un élément n'appartient qu'à un dossier au maximum ; le retirer d'un dossier
// le rend « sans dossier ». Supprimer un dossier ne supprime pas ses éléments.

const FOLDER_COLLECTIONS = { characters: 'characterFolders', music: 'musicFolders', journal: 'journalFolders' };

function cleanFolderName(name) {
  const cleaned = String(name ?? '').trim().slice(0, 60);
  if (!cleaned) throw httpError(400, 'Le nom du dossier est requis');
  return cleaned;
}

function folderCollection(state, kind) {
  const key = FOLDER_COLLECTIONS[kind];
  if (!key) throw httpError(400, 'Type de dossier inconnu');
  return key;
}

function createFolder(roomId, kind, name, { isGm = false } = {}) {
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  const cleaned = cleanFolderName(name);
  return mutateRoom(roomId, (state) => {
    const key = folderCollection(state, kind);
    if (state[key].length >= 100) {
      throw httpError(400, 'La campagne a atteint la limite de 100 dossiers');
    }
    const now = new Date().toISOString();
    const folder = { id: crypto.randomUUID(), name: cleaned, itemIds: [], createdAt: now, updatedAt: now };
    state[key] = [...state[key], folder];
    return clone(folder);
  });
}

function renameFolder(roomId, kind, folderId, name, { isGm = false } = {}) {
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  const cleaned = cleanFolderName(name);
  return mutateRoom(roomId, (state) => {
    const key = folderCollection(state, kind);
    const folder = state[key].find((entry) => entry.id === folderId);
    if (!folder) throw httpError(404, 'Dossier introuvable');
    folder.name = cleaned;
    folder.updatedAt = new Date().toISOString();
    return clone(folder);
  });
}

function deleteFolder(roomId, kind, folderId, { isGm = false } = {}) {
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  return mutateRoom(roomId, (state) => {
    const key = folderCollection(state, kind);
    if (!state[key].some((entry) => entry.id === folderId)) throw httpError(404, 'Dossier introuvable');
    // Les éléments du dossier redeviennent « sans dossier », ils ne sont pas supprimés.
    state[key] = state[key].filter((entry) => entry.id !== folderId);
    return { id: folderId };
  });
}

/** Range un élément dans un dossier (ou le retire de tout dossier si null) :
 *  il est retiré de tous les autres dossiers, puis ajouté au dossier cible. */
function assignFolder(roomId, kind, itemId, folderId, itemKindLabel, { isGm = false } = {}) {
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  const targetId = folderId === null ? null : String(folderId || '').trim();
  if (folderId !== null && !targetId) throw httpError(400, 'Dossier invalide');
  return mutateRoom(roomId, (state) => {
    const key = folderCollection(state, kind);
    const items = kind === 'characters' ? state.characters : kind === 'music' ? state.musicTracks : state.notes;
    const item = items.find((entry) => entry.id === itemId);
    if (!item) throw httpError(404, itemKindLabel);
    // Les notes de contenu des cartes ne sont pas des journals : on ne les
    // range pas dans les dossiers du journal.
    if (kind === 'journal' && item.kind === 'card') {
      throw httpError(400, 'Cette note est liée à une carte : elle ne peut pas être rangée dans un dossier de journal');
    }
    const target = targetId ? state[key].find((entry) => entry.id === targetId) : null;
    if (targetId && !target) throw httpError(404, 'Dossier introuvable');
    // Déjà rangé dans le dossier cible : rien à changer (pas de déplacement
    // en fin de liste ni de updatedAt pour un no-op, ex. dépôt drag'n'drop).
    if (target && target.itemIds.includes(itemId)) return { itemId, folderId: targetId };
    const now = new Date().toISOString();
    state[key] = state[key].map((folder) => {
      const itemIds = folder.itemIds.filter((id) => id !== itemId);
      if (folder.id === targetId) itemIds.push(itemId);
      return itemIds.length === folder.itemIds.length ? folder : { ...folder, itemIds, updatedAt: now };
    });
    return { itemId, folderId: targetId };
  });
}

export function createCharacterFolder(roomId, name, options = {}) {
  return createFolder(roomId, 'characters', name, options);
}

export function renameCharacterFolder(roomId, folderId, name, options = {}) {
  return renameFolder(roomId, 'characters', folderId, name, options);
}

export function deleteCharacterFolder(roomId, folderId, options = {}) {
  return deleteFolder(roomId, 'characters', folderId, options);
}

export function assignCharacterFolder(roomId, characterId, folderId, options = {}) {
  return assignFolder(roomId, 'characters', characterId, folderId, 'Personnage introuvable', options);
}

export function createMusicFolder(roomId, name, options = {}) {
  return createFolder(roomId, 'music', name, options);
}

export function renameMusicFolder(roomId, folderId, name, options = {}) {
  return renameFolder(roomId, 'music', folderId, name, options);
}

export function deleteMusicFolder(roomId, folderId, options = {}) {
  return deleteFolder(roomId, 'music', folderId, options);
}

export function assignMusicTrackFolder(roomId, trackId, folderId, options = {}) {
  return assignFolder(roomId, 'music', trackId, folderId, 'Musique introuvable', options);
}

export function createJournalFolder(roomId, name, options = {}) {
  return createFolder(roomId, 'journal', name, options);
}

export function renameJournalFolder(roomId, folderId, name, options = {}) {
  return renameFolder(roomId, 'journal', folderId, name, options);
}

export function deleteJournalFolder(roomId, folderId, options = {}) {
  return deleteFolder(roomId, 'journal', folderId, options);
}

export function assignJournalNoteFolder(roomId, noteId, folderId, options = {}) {
  return assignFolder(roomId, 'journal', noteId, folderId, 'Note introuvable', options);
}
