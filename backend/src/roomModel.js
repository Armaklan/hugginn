import { expandBoardForElements, normalizeBoard } from './geometry.js';
import { projectSheetData } from '../../shared/characterSheet.js';
import { normalizeThemeId, sanitizeThemeCustom } from '../../shared/themes.js';
import { sanitizeDiceSystems } from '../../shared/diceSystems.js';

export const DEFAULT_SCENE_ID = 'main';

export function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createEmptyBoard() {
  return {
    width: 1600,
    height: 1000,
    bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 },
    background: '',
    gridSize: 50,
    gridVisible: true,
    backgroundColor: '#171b22',
  };
}

function cleanText(value, fallback, max = 80) {
  const text = String(value ?? '').trim().slice(0, max);
  return text || fallback;
}

function safeSceneId(value, index) {
  const id = String(value || '');
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : `scene-${index + 1}`;
}

export function normalizeScene(scene, index = 0) {
  const now = new Date().toISOString();
  const elements = Array.isArray(scene.elements) ? scene.elements : [];
  return {
    id: safeSceneId(scene.id, index),
    name: cleanText(scene.name, `Scène ${index + 1}`),
    chapter: cleanText(scene.chapter, '', 120),
    visibility: scene.visibility === 'private' ? 'private' : 'public',
    ownerId: scene.ownerId ? String(scene.ownerId) : null,
    board: expandBoardForElements(normalizeBoard(scene.board || createEmptyBoard()), elements, 0),
    elements,
    createdAt: scene.createdAt || now,
    updatedAt: scene.updatedAt || now,
  };
}

/**
 * Migre les anciennes salles (board/elements à la racine) vers une scène
 * publique initiale, puis normalise chaque tableau blanc indépendamment.
 */
export function normalizeRoom(state) {
  const now = new Date().toISOString();
  state.createdAt = state.createdAt || now;
  state.updatedAt = state.updatedAt || now;
  state.revision = state.revision || 1;
  state.characters = Array.isArray(state.characters) ? state.characters : [];
  state.messages = Array.isArray(state.messages) ? state.messages : [];
  state.rolls = Array.isArray(state.rolls) ? state.rolls : [];
  state.notes = (Array.isArray(state.notes) ? state.notes : []).map((note) => normalizeNote(note));
  // Musiques de campagne : bibliothèque partagée et lecture en cours. Les
  // anciennes salles n'ont pas ces champs : ils sont initialisés vides.
  state.musicTracks = (Array.isArray(state.musicTracks) ? state.musicTracks : [])
    .filter((track) => track && typeof track.id === 'string' && typeof track.dataUrl === 'string');
  const playback = state.musicPlayback && typeof state.musicPlayback === 'object' ? state.musicPlayback : {};
  state.musicPlayback = {
    trackId: typeof playback.trackId === 'string' ? playback.trackId : null,
    playing: playback.playing === true,
    startedAt: typeof playback.startedAt === 'string' ? playback.startedAt : null,
    startedBy: typeof playback.startedBy === 'string' ? playback.startedBy : null,
  };
  // Une lecture dont la piste a disparu ne doit pas survivre à la migration.
  if (state.musicPlayback.playing && !state.musicTracks.some((track) => track.id === state.musicPlayback.trackId)) {
    state.musicPlayback = { trackId: null, playing: false, startedAt: null, startedBy: null };
  }
  // Thème graphique de la campagne : les anciennes salles n'ont pas ce champ,
  // une valeur inconnue (ou absente) retombe sur le thème standard.
  state.theme = normalizeThemeId(state.theme);
  // Personnalisation des couleurs de base par le MJ : les entrées invalides
  // sont silencieusement ignorées à la lecture (migration).
  state.themeCustom = sanitizeThemeCustom(state.themeCustom);
  // Systèmes de dés déclaratifs de la campagne (saisis par le MJ ou contribués
  // par les templates associés) : les entrées invalides sont ignorées.
  state.diceSystems = sanitizeDiceSystems(state.diceSystems);
  // Dossiers de campagne rangeant les personnages et les musiques (MJ) :
  // les anciennes salles n'ont pas ces champs, ils démarrent vides.
  state.characterFolders = normalizeFolders(state.characterFolders, new Set(state.characters.map((character) => character.id)), now);
  state.musicFolders = normalizeFolders(state.musicFolders, new Set(state.musicTracks.map((track) => track.id)), now);
  // Dossiers de journal : seuls les blocs-notes sont rangeables, jamais les
  // notes de contenu des cartes (kind 'card').
  state.journalFolders = normalizeFolders(state.journalFolders, new Set(state.notes.filter((note) => note.kind !== 'card').map((note) => note.id)), now);

  if (!Array.isArray(state.scenes) || state.scenes.length === 0) {
    state.scenes = [{
      id: DEFAULT_SCENE_ID,
      name: cleanText(state.scene, 'Première scène'),
      chapter: cleanText(state.chapter, '', 120),
      visibility: 'public',
      ownerId: null,
      board: state.board || createEmptyBoard(),
      elements: Array.isArray(state.elements) ? state.elements : [],
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
    }];
  }

  const usedIds = new Set();
  state.scenes = state.scenes.map((scene, index) => {
    const normalized = normalizeScene(scene, index);
    const base = normalized.id;
    let suffix = 1;
    while (usedIds.has(normalized.id)) {
      suffix += 1;
      normalized.id = `${base.slice(0, 55)}-${suffix}`;
    }
    usedIds.add(normalized.id);
    return normalized;
  });

  if (state.activeSceneId === undefined || (state.activeSceneId !== null && !state.scenes.some((scene) => scene.id === state.activeSceneId))) {
    state.activeSceneId = state.scenes[0].id;
  }

  // Les champs racine ne sont plus une source de vérité : ils sont projetés
  // pour la scène courante dans les réponses API.
  delete state.board;
  delete state.elements;
  delete state.scene;
  delete state.chapter;
  return state;
}

export function findScene(state, sceneId) {
  return state.scenes.find((scene) => scene.id === sceneId) || null;
}

export function getScene(state, sceneId) {
  const id = sceneId || state.activeSceneId || state.scenes[0]?.id;
  const scene = findScene(state, id);
  if (!scene) throw httpError(404, 'Scène introuvable');
  return scene;
}

/** Les scènes publiques sont visibles dans la campagne ; une scène privée
 * n’est visible que par le MJ qui l’a créée. `isGm` indique si l'utilisateur
 * est le Maître du jeu de cette campagne (voir isCampaignGm dans auth.js). */
export function canAccessScene(user, scene, fullAccess = false, isGm = false) {
  if (!scene) return false;
  // Une clé API identifie un outil externe, pas un administrateur : elle peut
  // lire les scènes publiques, mais ne donne jamais accès aux scènes privées.
  if (scene.visibility === 'public') return Boolean(user) || fullAccess;
  return Boolean(user && isGm && scene.ownerId === user.id);
}

export function canManageScene(user, scene, fullAccess = false, isGm = false) {
  return Boolean(isGm) && canAccessScene(user, scene, fullAccess, isGm);
}

/** Normalise la visibilité d'un journal (migration : les anciennes notes sont
 * publiques). `allowedUserIds` liste les joueurs autorisés quand la note est
 * privée ; le MJ de la campagne a toujours accès, sans y être listé. */
export function normalizeNote(note) {
  const allowedUserIds = Array.isArray(note.allowedUserIds)
    ? [...new Set(note.allowedUserIds.map((id) => String(id).trim()).filter(Boolean))].slice(0, 200)
    : [];
  return { ...note, visibility: note.visibility === 'private' ? 'private' : 'public', allowedUserIds };
}

/** Un journal public est visible par tout membre de la campagne (et par une
 * clé API, comme les scènes publiques). Un journal privé n'est accessible
 * qu'au MJ de la campagne et aux joueurs listés dans `allowedUserIds` ; les
 * autres ne doivent pas en révéler l'existence (404). Les notes de contenu
 * des cartes du tableau (`kind: 'card'`) ne sont pas des journals : elles
 * suivent les règles de la salle, comme avant. */
export function canAccessNote(user, note, fullAccess = false, isGm = false) {
  if (!note) return false;
  if (note.kind === 'card' || note.visibility !== 'private') return Boolean(user) || fullAccess;
  if (!user) return false;
  if (isGm) return true;
  return Array.isArray(note.allowedUserIds) && note.allowedUserIds.includes(user.id);
}

/** Projection d'un journal : `yjsState` (binaire) reste interne au serveur et
 * la liste des joueurs autorisés n'est exposée qu'au MJ. */
export function projectNote(note, isGm = false) {
  const { yjsState, ...publicNote } = clone(note);
  if (!isGm) delete publicNote.allowedUserIds;
  return publicNote;
}

/**
 * Normalise les dossiers de campagne (personnages ou musiques) : entrées
 * invalides ignorées, identifiants de dossiers dédoublonnés, éléments
 * inconnus ou déjà rangés ailleurs retirés (un élément n'appartient qu'à un
 * dossier). Les anciennes salles n'ont pas ces champs : ils démarrent vides.
 */
export function normalizeFolders(folders, validItemIds, now) {
  const usedFolderIds = new Set();
  const assignedItemIds = new Set();
  const list = (Array.isArray(folders) ? folders : [])
    .filter((folder) => folder && typeof folder.id === 'string' && folder.id.trim())
    .slice(0, 100)
    .map((folder, index) => {
      let id = folder.id.trim().slice(0, 64);
      let suffix = 1;
      while (usedFolderIds.has(id)) {
        suffix += 1;
        id = `${folder.id.trim().slice(0, 55)}-${suffix}`;
      }
      usedFolderIds.add(id);
      const itemIds = [];
      for (const rawId of Array.isArray(folder.itemIds) ? folder.itemIds : []) {
        const itemId = String(rawId);
        if (!validItemIds.has(itemId) || assignedItemIds.has(itemId)) continue;
        assignedItemIds.add(itemId);
        itemIds.push(itemId);
      }
      return {
        id,
        name: cleanText(folder.name, `Dossier ${index + 1}`, 60),
        itemIds,
        createdAt: folder.createdAt || now,
        updatedAt: folder.updatedAt || now,
      };
    });
  return list;
}

export function sceneSummary(scene) {
  return {
    id: scene.id,
    name: scene.name,
    chapter: scene.chapter,
    visibility: scene.visibility,
    // Couleur de fond du tableau blanc ('' = couleur du thème actif).
    backgroundColor: scene.board?.backgroundColor ?? '',
    createdAt: scene.createdAt,
    updatedAt: scene.updatedAt,
  };
}

/** Applique les champs gmOnly aux fiches et aux templates projetés.
 * `isGm` indique si l'utilisateur est le MJ de la campagne. */
export function projectCharacter(character, user, isGm = false) {
  const copy = clone(character);
  const canEdit = isGm || Boolean(user && copy.ownerId && copy.ownerId === user.id);
  const projectedCharacter = { ...copy, ownerId: copy.ownerId || null, canEdit };
  if (!copy.sheet) return projectedCharacter;
  const projected = projectSheetData(copy.sheet, copy.values, isGm);
  // Les états actifs ne sont pas filtrés : toute personne pouvant éditer la
  // fiche peut les modifier, y compris ceux posés par le MJ.
  return { ...projectedCharacter, sheet: projected.schema, values: projected.values };
}

export function projectTemplate(template, user, isGm = false) {
  const copy = clone(template);
  const projected = projectSheetData(copy.schema, null, isGm);
  return { ...copy, schema: projected.schema };
}

/** Métadonnées d'une piste musicale : la data URL audio, volumineuse, reste
 * côté serveur et n'est servie que par la route dédiée /audio. */
export function musicTrackSummary(track) {
  const { dataUrl, ...summary } = track;
  return summary;
}

/**
 * Projette une salle pour un utilisateur donné. Seules les scènes accessibles
 * sont listées et seul le tableau blanc de la scène courante est exposé.
 * allowFallback est utilisé par le temps réel lorsqu’une scène devient privée.
 * isGm indique si l'utilisateur est le MJ de cette campagne.
 */
export function projectRoom(state, user, { sceneId = null, fullAccess = false, allowFallback = false, isGm = false } = {}) {
  const accessibleScenes = state.scenes.filter((scene) => canAccessScene(user, scene, fullAccess, isGm));
  let current = null;

  if (sceneId) {
    const requested = findScene(state, sceneId);
    if (!requested) {
      if (!allowFallback) throw httpError(404, 'Scène introuvable');
    } else if (canAccessScene(user, requested, fullAccess, isGm)) {
      current = requested;
    } else if (!allowFallback) {
      // Ne pas confirmer l’existence d’une scène privée à un autre utilisateur.
      throw httpError(404, 'Scène introuvable');
    }
  }

  if (!current) {
    const active = findScene(state, state.activeSceneId);
    current = active && canAccessScene(user, active, fullAccess, isGm) ? active : accessibleScenes[0] || null;
  }

  const active = findScene(state, state.activeSceneId);
  const activeSceneId = active && canAccessScene(user, active, fullAccess, isGm) ? active.id : null;
  // Journals visibles par ce lecteur : les privés ne sont projetés que pour le
  // MJ et les joueurs autorisés (yjsState reste interne, la liste des autorisés
  // n'est exposée qu'au MJ). La même liste alimente les titres des cartes :
  // une carte liée à un journal invisible ne doit pas en révéler le titre.
  const visibleNotes = state.notes.filter((note) => canAccessNote(user, note, fullAccess, isGm));
  const visibleNoteIds = new Set(visibleNotes.map((note) => note.id));
  const base = {
    id: state.id,
    name: state.name,
    revision: state.revision,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    activeSceneId,
    scenes: accessibleScenes.map(sceneSummary),
    characters: state.characters.map((character) => projectCharacter(character, user, isGm)),
    messages: clone(state.messages),
    rolls: clone(state.rolls),
    notes: visibleNotes.map((note) => projectNote(note, isGm)),
    // Musiques : métadonnées seulement (pas de data URL) + lecture en cours,
    // partagée par toute la campagne comme les messages et les jets.
    musicTracks: state.musicTracks.map(musicTrackSummary),
    musicPlayback: clone(state.musicPlayback),
    // Thème graphique appliqué par tous les clients de la campagne.
    theme: state.theme,
    // Personnalisation des couleurs de base par le MJ (null si aucune).
    themeCustom: state.themeCustom ? clone(state.themeCustom) : null,
    // Systèmes de dés déclaratifs de la campagne, utilisables dans les formules.
    diceSystems: clone(state.diceSystems),
    // Dossiers de rangement des personnages et des musiques (gérés par le MJ,
    // visibles par toute la campagne ; l'état plié reste local à chaque client).
    characterFolders: clone(state.characterFolders),
    musicFolders: clone(state.musicFolders),
    // Dossiers de journal, filtrés comme les notes : un dossier dont tous les
    // éléments sont invisibles pour ce lecteur n'est pas projeté, pour ne pas
    // révéler l'existence de journals privés.
    journalFolders: state.journalFolders.flatMap((folder) => {
      const itemIds = folder.itemIds.filter((id) => visibleNoteIds.has(id));
      if (folder.itemIds.length > 0 && itemIds.length === 0) return [];
      return [{ ...folder, itemIds }];
    }),
    // Indique au frontend si l'utilisateur courant est le MJ de cette campagne.
    isGm: Boolean(isGm),
  };

  if (!current) {
    return {
      ...base,
      sceneId: null,
      scene: 'Aucune scène visible',
      chapter: '',
      sceneVisibility: null,
      board: createEmptyBoard(),
      elements: [],
    };
  }

  // Les cartes affichent le titre actuel de leur note liée ; le label stocké
  // sert de repli lorsque la note est introuvable (ou invisible pour ce lecteur).
  const noteTitles = new Map(visibleNotes.map((note) => [note.id, note.title]));

  return {
    ...base,
    sceneId: current.id,
    scene: current.name,
    chapter: current.chapter,
    sceneVisibility: current.visibility,
    board: clone(current.board),
    elements: clone(current.elements).map((element) => {
      if (!element || element.type !== 'card') return element;
      const title = noteTitles.get(element.data?.noteId);
      if (title === undefined) return element;
      return { ...element, data: { ...element.data, label: title } };
    }),
  };
}
