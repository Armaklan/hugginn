import type { AdminOverview, BoardElement, Campaign, Character, CharacterTemplate, DiceSystem, ElementPatch, Folder, JournalNote, MusicPlayback, MusicTrack, RoomState, SceneSummary, SceneVisibility, ThemeCustom, ThemeId, User } from './types';
import { appendQueryParam, isApiResourceUrl } from './fileUrl';

// import.meta.env est absent hors Vite (tests node / esbuild) : accès prudent.
const API_ROOT = ((import.meta.env?.VITE_API_URL as string | undefined) || '').replace(/\/$/, '');
const TOKEN_KEY = 'hugginn.session';

export function getStoredToken(): string {
  return typeof localStorage === 'undefined' ? '' : localStorage.getItem(TOKEN_KEY) || '';
}

export function storeToken(token: string) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const response = await fetch(`${API_ROOT}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Session expirée ou révoquée : on déconnecte pour revenir à la connexion.
    if (response.status === 401 && !path.includes('/auth/login')) {
      storeToken('');
      window.dispatchEvent(new Event('hugginn:session-expired'));
    }
    const error = new Error(body.error || `Erreur API (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return body as T;
}

// --- Salles et scènes ---

const withScene = (path: string, sceneId?: string | null) => sceneId ? `${path}?scene=${encodeURIComponent(sceneId)}` : path;

export const getRoom = (roomId: string, sceneId?: string | null) => apiRequest<RoomState>(withScene(`/api/rooms/${encodeURIComponent(roomId)}`, sceneId));
export const createElement = (roomId: string, element: Partial<BoardElement>, sceneId?: string | null) => apiRequest<BoardElement>(withScene(`/api/rooms/${roomId}/elements`, sceneId), { method: 'POST', body: JSON.stringify(element) });
export const updateElementRequest = (roomId: string, id: string, patch: Partial<BoardElement>, sceneId?: string | null) => apiRequest<BoardElement>(withScene(`/api/rooms/${roomId}/elements/${id}`, sceneId), { method: 'PATCH', body: JSON.stringify(patch) });
export const deleteElementRequest = (roomId: string, id: string, sceneId?: string | null) => apiRequest<{ id: string }>(withScene(`/api/rooms/${roomId}/elements/${id}`, sceneId), { method: 'DELETE' });
export const replaceElementsRequest = (roomId: string, elements: BoardElement[], sceneId?: string | null) => apiRequest<RoomState>(withScene(`/api/rooms/${roomId}/elements`, sceneId), { method: 'PUT', body: JSON.stringify({ elements }) });

/** Repli HTTP du message WebSocket elements:patch : PATCH unitaires séquentiels. */
export const patchElementsRequest = async (roomId: string, patches: ElementPatch[], sceneId?: string | null) => {
  const updated: BoardElement[] = [];
  for (const { id, patch } of patches) {
    updated.push(await updateElementRequest(roomId, id, patch, sceneId));
  }
  return updated;
};
export const updateBoardRequest = (roomId: string, patch: Partial<RoomState['board']>, sceneId?: string | null) => apiRequest<RoomState>(withScene(`/api/rooms/${roomId}/board`, sceneId), { method: 'PUT', body: JSON.stringify(patch) });

// --- Images du board (uploads sur disque) ---

export interface RoomUpload {
  id: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
}

/** Envoie une image au serveur, qui l'enregistre sur disque ; retourne son URL
 *  standard à référencer dans l'élément (plus de data URL dans le JSON). */
export const uploadImageRequest = (roomId: string, payload: { name: string; dataUrl: string }) =>
  apiRequest<RoomUpload>(`/api/rooms/${encodeURIComponent(roomId)}/uploads`, { method: 'POST', body: JSON.stringify(payload) });

/** Lit un fichier local pour les routes JSON qui attendent une data URL. */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Impossible de lire ce fichier'));
    reader.readAsDataURL(file);
  });
}

/**
 * URL affichable d'un fichier protégé de l'API (image uploadée) : préfixe API
 * puis jeton de session en query, car une balise <img> ne peut pas poser
 * d'en-tête Authorization. Toute autre URL (data URL, chemin public, URL
 * externe) est retournée telle quelle — le jeton ne lui est jamais divulgé.
 * À utiliser uniquement pour l'affichage : ne jamais stocker le résultat.
 */
export function authenticatedFileUrl(path: string): string {
  if (!isApiResourceUrl(path)) return path;
  const url = `${API_ROOT}${path}`;
  const token = getStoredToken();
  return token ? appendQueryParam(url, 'token', token) : url;
}
export const rollRequest = (roomId: string, formula: string, author: string, diceColor?: string) => apiRequest(`/api/rooms/${roomId}/rolls`, { method: 'POST', body: JSON.stringify({ formula, author, ...(diceColor ? { diceColor } : {}) }) });

// --- Feuilles de personnage dynamiques ---

export const getCharacterTemplates = (roomId: string) =>
  apiRequest<CharacterTemplate[]>(`/api/rooms/${encodeURIComponent(roomId)}/character-templates`);
export const createCharacterRequest = (roomId: string, payload: { templateId: string; name: string }) =>
  apiRequest<Character>(`/api/rooms/${encodeURIComponent(roomId)}/characters`, { method: 'POST', body: JSON.stringify(payload) });
export const updateCharacterRequest = (roomId: string, id: string, patch: Partial<Character>) =>
  apiRequest<Character>(`/api/rooms/${encodeURIComponent(roomId)}/characters/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const getCampaignMembers = (roomId: string) =>
  apiRequest<User[]>(`/api/rooms/${encodeURIComponent(roomId)}/members`);
/** MJ : liste de tous les comptes associables à la campagne (hors admin global). */
export const getAvailableUsers = (roomId: string) =>
  apiRequest<User[]>(`/api/rooms/${encodeURIComponent(roomId)}/available-users`);
/** MJ : remplace les membres de la campagne. */
export const setRoomMembers = (roomId: string, userIds: string[]) =>
  apiRequest<User[]>(`/api/rooms/${encodeURIComponent(roomId)}/members`, { method: 'PUT', body: JSON.stringify({ userIds }) });
/** MJ : liste de tous les templates valides du catalogue. */
export const getAvailableTemplates = (roomId: string) =>
  apiRequest<CharacterTemplate[]>(`/api/rooms/${encodeURIComponent(roomId)}/available-templates`);
/** MJ : remplace les templates associés à la campagne. */
export const setRoomTemplates = (roomId: string, templateIds: string[]) =>
  apiRequest<Campaign>(`/api/rooms/${encodeURIComponent(roomId)}/templates`, { method: 'PUT', body: JSON.stringify({ templateIds }) });
/** MJ : remplace les systèmes de dés saisis manuellement (retourne la liste
 *  complète de la campagne, systèmes de templates compris). */
export const setRoomDiceSystems = (roomId: string, systems: unknown[]) =>
  apiRequest<DiceSystem[]>(`/api/rooms/${encodeURIComponent(roomId)}/dice-systems`, { method: 'PUT', body: JSON.stringify({ systems }) });

// --- Liens d'invitation ---

export interface InviteInfo {
  campaignId: string;
  campaignName: string;
  createCharacter: boolean;
  templateId: string | null;
  templateName: string | null;
}

export interface CampaignInvite {
  token: string;
  url: string;
  config: { createCharacter: boolean; templateId: string | null };
}

export interface InviteRedeemResult {
  token?: string;
  user?: User;
  generatedPassword?: string | null;
  campaignId: string;
  campaignName: string;
  characterId: string | null;
}

/** Public : infos sur une invitation (sans authentification). */
export const getInviteInfo = (token: string) =>
  apiRequest<InviteInfo>(`/api/invite/${encodeURIComponent(token)}`);
/** Public : crée un compte via une invitation et rejoint la campagne. */
export const registerWithInvite = (token: string, payload: { displayName: string; login?: string; password?: string }) =>
  apiRequest<InviteRedeemResult>(`/api/invite/${encodeURIComponent(token)}/register`, { method: 'POST', body: JSON.stringify(payload) });
/** Public : connecte un compte existant via une invitation et rejoint la campagne. */
export const loginWithInvite = (token: string, payload: { login: string; password: string }) =>
  apiRequest<InviteRedeemResult>(`/api/invite/${encodeURIComponent(token)}/login`, { method: 'POST', body: JSON.stringify(payload) });
/** Authentifié : rejoint la campagne via une invitation. */
export const redeemInvite = (token: string) =>
  apiRequest<InviteRedeemResult>(`/api/invite/${encodeURIComponent(token)}/redeem`, { method: 'POST' });
/** MJ : lit le lien d'invitation courant (null si aucun). */
export const getRoomInvite = (roomId: string) =>
  apiRequest<CampaignInvite | null>(`/api/rooms/${encodeURIComponent(roomId)}/invite`);
/** MJ : génère ou régénère le lien d'invitation (invalide l'ancien). */
export const generateRoomInvite = (roomId: string, config: { createCharacter: boolean; templateId: string | null }) =>
  apiRequest<CampaignInvite>(`/api/rooms/${encodeURIComponent(roomId)}/invite`, { method: 'POST', body: JSON.stringify(config) });
/** MJ : révoque le lien d'invitation courant. */
export const revokeRoomInvite = (roomId: string) =>
  apiRequest<{ ok: boolean }>(`/api/rooms/${encodeURIComponent(roomId)}/invite`, { method: 'DELETE' });
export const assignCharacterOwnerRequest = (roomId: string, id: string, ownerId: string | null) =>
  apiRequest<Character>(`/api/rooms/${encodeURIComponent(roomId)}/characters/${encodeURIComponent(id)}/owner`, { method: 'PATCH', body: JSON.stringify({ ownerId }) });
/** MJ : supprime un personnage de la campagne. */
export const deleteCharacterRequest = (roomId: string, id: string) =>
  apiRequest<{ id: string }>(`/api/rooms/${encodeURIComponent(roomId)}/characters/${encodeURIComponent(id)}`, { method: 'DELETE' });

// --- Dossiers de personnages (MJ) ---------------------------------------------

export const createCharacterFolderRequest = (roomId: string, name: string) =>
  apiRequest<Folder>(`/api/rooms/${encodeURIComponent(roomId)}/character-folders`, { method: 'POST', body: JSON.stringify({ name }) });
export const renameCharacterFolderRequest = (roomId: string, folderId: string, name: string) =>
  apiRequest<Folder>(`/api/rooms/${encodeURIComponent(roomId)}/character-folders/${encodeURIComponent(folderId)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
export const deleteCharacterFolderRequest = (roomId: string, folderId: string) =>
  apiRequest<{ id: string }>(`/api/rooms/${encodeURIComponent(roomId)}/character-folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' });
/** Range le personnage dans un dossier, ou le retire de tout dossier (null). */
export const assignCharacterFolderRequest = (roomId: string, characterId: string, folderId: string | null) =>
  apiRequest<{ itemId: string; folderId: string | null }>(`/api/rooms/${encodeURIComponent(roomId)}/characters/${encodeURIComponent(characterId)}/folder`, { method: 'PATCH', body: JSON.stringify({ folderId }) });

/** Repli HTTP quand le WebSocket est coupé : persiste la couleur de dés du compte. */
export const updateDiceColorRequest = (color: string) =>
  apiRequest<{ user: User }>('/api/auth/me/dice-color', { method: 'PATCH', body: JSON.stringify({ color }) });

// --- Blocs-notes collaboratifs du journal ---

export interface NotePayload {
  id?: string;
  title: string;
  content: string;
  /** MJ uniquement : visibilité du journal et joueurs autorisés. */
  visibility?: 'public' | 'private';
  allowedUserIds?: string[];
}

const noteBody = (note: NotePayload, author: string) => JSON.stringify({
  title: note.title,
  content: note.content,
  author,
  ...(note.visibility ? { visibility: note.visibility } : {}),
  ...(note.allowedUserIds ? { allowedUserIds: note.allowedUserIds } : {}),
});

export const saveNoteRequest = (roomId: string, note: NotePayload, author: string) => note.id
  ? apiRequest<JournalNote>(`/api/rooms/${roomId}/notes/${encodeURIComponent(note.id)}`, { method: 'PATCH', body: noteBody(note, author) })
  : apiRequest<JournalNote>(`/api/rooms/${roomId}/notes`, { method: 'POST', body: noteBody(note, author) });
export const deleteNoteRequest = (roomId: string, id: string) => apiRequest<{ id: string }>(`/api/rooms/${roomId}/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });

export interface JournalImportResult {
  notes: JournalNote[];
  folder: Folder | null;
  imageCount: number;
  ignoredCount: number;
}

/** Importe un Markdown (content) ou un ZIP (dataUrl) via la route atomique. */
export const importJournalRequest = (roomId: string, payload: { name: string; content?: string; dataUrl?: string }) =>
  apiRequest<JournalImportResult>(`/api/rooms/${encodeURIComponent(roomId)}/notes/import`, { method: 'POST', body: JSON.stringify(payload) });

/** MJ : change la visibilité d'un journal (public, ou privé + joueurs autorisés). */
export const updateNoteVisibilityRequest = (roomId: string, id: string, patch: { visibility: 'public' | 'private'; allowedUserIds: string[] }) =>
  apiRequest<JournalNote>(`/api/rooms/${encodeURIComponent(roomId)}/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });

/** Projection markdown d'un journal édité en collaboratif ; `keepalive` survit
 *  à la fermeture de l'onglet ou de la fenêtre détachée. */
export const saveNoteProjectionRequest = (roomId: string, note: NotePayload, author: string) =>
  apiRequest<JournalNote>(`/api/rooms/${roomId}/notes/${encodeURIComponent(note.id ?? '')}`, {
    method: 'PATCH',
    body: noteBody(note, author),
    keepalive: true,
  });

export interface ScenePayload {
  name: string;
  chapter?: string;
  visibility: SceneVisibility;
  /** Couleur de fond du tableau (hex #rrggbb) ; '' suit la couleur du thème. */
  backgroundColor?: string;
}

export const createSceneRequest = (roomId: string, payload: ScenePayload) =>
  apiRequest<SceneSummary>(`/api/rooms/${roomId}/scenes`, { method: 'POST', body: JSON.stringify(payload) });
export const updateSceneRequest = (roomId: string, sceneId: string, patch: Partial<ScenePayload>) =>
  apiRequest<SceneSummary>(`/api/rooms/${roomId}/scenes/${sceneId}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const activateSceneRequest = (roomId: string, sceneId: string) =>
  apiRequest<RoomState>(`/api/rooms/${roomId}/scenes/${sceneId}/activate`, { method: 'POST' });
/** MJ : supprime une scène et son tableau blanc (refusé pour la dernière scène). */
export const deleteSceneRequest = (roomId: string, sceneId: string) =>
  apiRequest<{ id: string; deletedNoteIds: string[]; activeSceneId: string | null }>(`/api/rooms/${roomId}/scenes/${sceneId}`, { method: 'DELETE' });

// --- Musiques de campagne ---

export const uploadMusicTrackRequest = (roomId: string, payload: { name: string; dataUrl: string }) =>
  apiRequest<MusicTrack>(`/api/rooms/${encodeURIComponent(roomId)}/music`, { method: 'POST', body: JSON.stringify(payload) });
export const renameMusicTrackRequest = (roomId: string, trackId: string, name: string) =>
  apiRequest<MusicTrack>(`/api/rooms/${encodeURIComponent(roomId)}/music/${encodeURIComponent(trackId)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
export const deleteMusicTrackRequest = (roomId: string, trackId: string) =>
  apiRequest<{ id: string }>(`/api/rooms/${encodeURIComponent(roomId)}/music/${encodeURIComponent(trackId)}`, { method: 'DELETE' });
/** Repli HTTP du message WebSocket music:playback. */
export const setMusicPlaybackRequest = (roomId: string, trackId: string | null, playing: boolean) =>
  apiRequest<MusicPlayback>(`/api/rooms/${encodeURIComponent(roomId)}/music/playback`, { method: 'PUT', body: JSON.stringify({ trackId, playing }) });

// --- Dossiers de musiques (MJ) -------------------------------------------------

export const createMusicFolderRequest = (roomId: string, name: string) =>
  apiRequest<Folder>(`/api/rooms/${encodeURIComponent(roomId)}/music-folders`, { method: 'POST', body: JSON.stringify({ name }) });
export const renameMusicFolderRequest = (roomId: string, folderId: string, name: string) =>
  apiRequest<Folder>(`/api/rooms/${encodeURIComponent(roomId)}/music-folders/${encodeURIComponent(folderId)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
export const deleteMusicFolderRequest = (roomId: string, folderId: string) =>
  apiRequest<{ id: string }>(`/api/rooms/${encodeURIComponent(roomId)}/music-folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' });
/** Range la piste dans un dossier, ou la retire de tout dossier (null). */
export const assignMusicTrackFolderRequest = (roomId: string, trackId: string, folderId: string | null) =>
  apiRequest<{ itemId: string; folderId: string | null }>(`/api/rooms/${encodeURIComponent(roomId)}/music/${encodeURIComponent(trackId)}/folder`, { method: 'PATCH', body: JSON.stringify({ folderId }) });

// --- Dossiers de journal (MJ) --------------------------------------------------

export const createJournalFolderRequest = (roomId: string, name: string) =>
  apiRequest<Folder>(`/api/rooms/${encodeURIComponent(roomId)}/journal-folders`, { method: 'POST', body: JSON.stringify({ name }) });
export const renameJournalFolderRequest = (roomId: string, folderId: string, name: string) =>
  apiRequest<Folder>(`/api/rooms/${encodeURIComponent(roomId)}/journal-folders/${encodeURIComponent(folderId)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
export const deleteJournalFolderRequest = (roomId: string, folderId: string) =>
  apiRequest<{ id: string }>(`/api/rooms/${encodeURIComponent(roomId)}/journal-folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' });
/** Range un bloc-note dans un dossier, ou le retire de tout dossier (null). */
export const assignJournalNoteFolderRequest = (roomId: string, noteId: string, folderId: string | null) =>
  apiRequest<{ itemId: string; folderId: string | null }>(`/api/rooms/${encodeURIComponent(roomId)}/notes/${encodeURIComponent(noteId)}/folder`, { method: 'PATCH', body: JSON.stringify({ folderId }) });

/** Charge utile de theme:set : thème seul, personnalisation seule, ou les deux. */
export interface ThemePayload {
  theme?: ThemeId;
  custom?: ThemeCustom | null;
}

/** Repli HTTP du message WebSocket theme:set : applique un thème et/ou sa
 *  personnalisation de couleurs à la campagne (MJ). */
export const setThemeRequest = (roomId: string, payload: ThemePayload) =>
  apiRequest<{ theme: ThemeId; custom: ThemeCustom | null }>(`/api/rooms/${encodeURIComponent(roomId)}/theme`, { method: 'PUT', body: JSON.stringify(payload) });

/**
 * Télécharge le contenu audio d'une piste (route binaire authentifiée) et
 * retourne une URL objet utilisable par un élément <audio>. L'appelant gère
 * le cache et la révocation des URL objet.
 */
export async function fetchMusicAudioUrl(roomId: string, trackId: string): Promise<string> {
  const token = getStoredToken();
  const response = await fetch(`${API_ROOT}/api/rooms/${encodeURIComponent(roomId)}/music/${encodeURIComponent(trackId)}/audio`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.error || `Erreur API (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return URL.createObjectURL(await response.blob());
}

// --- Authentification ---

export interface LoginResponse {
  token: string;
  user: User;
  campaigns: Campaign[];
}

export const loginRequest = (login: string, password: string) =>
  apiRequest<LoginResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify({ login, password }) });
export const logoutRequest = () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
export const meRequest = () => apiRequest<{ user: User; campaigns: Campaign[] }>('/api/auth/me');

// --- Administration ---

export const adminOverview = () => apiRequest<AdminOverview>('/api/admin/overview');
export const adminCreateUser = (payload: { displayName: string; login?: string; password?: string; role?: string }) =>
  apiRequest<{ user: User; generatedPassword: string | null }>('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) });
export const adminUpdateUser = (userId: string, patch: { login?: string; displayName?: string; resetPassword?: boolean; role?: string }) =>
  apiRequest<{ user: User; generatedPassword: string | null }>(`/api/admin/users/${userId}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const adminDeleteUser = (userId: string) => apiRequest<{ id: string }>(`/api/admin/users/${userId}`, { method: 'DELETE' });
export const adminCreateCampaign = (payload: { id: string; name: string }) =>
  apiRequest<Campaign>('/api/admin/campaigns', { method: 'POST', body: JSON.stringify(payload) });
export const adminUpdateCampaign = (campaignId: string, patch: { name?: string }) =>
  apiRequest<Campaign>(`/api/admin/campaigns/${campaignId}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const adminDeleteCampaign = (campaignId: string) => apiRequest<{ id: string }>(`/api/admin/campaigns/${campaignId}`, { method: 'DELETE' });
export const adminSetCampaignMembers = (campaignId: string, userIds: string[]) =>
  apiRequest<User[]>(`/api/admin/campaigns/${campaignId}/members`, { method: 'PUT', body: JSON.stringify({ userIds }) });
export const adminSetCampaignGm = (campaignId: string, gmId: string | null) =>
  apiRequest<Campaign>(`/api/admin/campaigns/${campaignId}/gm`, { method: 'PUT', body: JSON.stringify({ gmId }) });
export const adminSetCampaignTemplates = (campaignId: string, templateIds: string[]) =>
  apiRequest<Campaign>(`/api/admin/campaigns/${campaignId}/templates`, { method: 'PUT', body: JSON.stringify({ templateIds }) });
export const adminGetTemplate = (templateId: string) =>
  apiRequest<CharacterTemplate>(`/api/admin/templates/${templateId}`);
export const adminCreateTemplate = (payload: { name: string; schema: Record<string, unknown> }) =>
  apiRequest<CharacterTemplate>('/api/admin/templates', { method: 'POST', body: JSON.stringify(payload) });
export const adminUpdateTemplate = (templateId: string, payload: { name: string; schema: Record<string, unknown> }) =>
  apiRequest<CharacterTemplate>(`/api/admin/templates/${templateId}`, { method: 'PUT', body: JSON.stringify(payload) });
export const adminDeleteTemplate = (templateId: string) => apiRequest<{ id: string }>(`/api/admin/templates/${templateId}`, { method: 'DELETE' });

// --- WebSocket ---

export function socketUrl(roomId: string, name: string, sceneId?: string | null) {
  const token = getStoredToken();
  const configured = import.meta.env?.VITE_WS_URL as string | undefined;
  if (configured) {
    const url = new URL(configured);
    url.searchParams.set('room', roomId);
    url.searchParams.set('name', name);
    if (sceneId) url.searchParams.set('scene', sceneId);
    if (token) url.searchParams.set('token', token);
    return url.toString();
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ room: roomId, name });
  if (sceneId) params.set('scene', sceneId);
  if (token) params.set('token', token);
  return `${protocol}//${window.location.host}/ws?${params}`;
}
