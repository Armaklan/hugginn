import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import {
  getRoom, getRoomForUser, getNote, addElement, updateElement, deleteElement, updateBoard,
  replaceElements, patchElements, addMessage, addRoll, createCharacter, updateCharacter, assignCharacterOwner, deleteCharacter, upsertNote, deleteNote,
  createScene, updateScene, activateScene, deleteScene, flush, setTemplateCatalogProvider, DATA_DIR,
  addMusicTrack, renameMusicTrack, deleteMusicTrack, setMusicPlayback, getMusicTrackAudio, parseMusicDataUrl,
  setRoomTheme, setManualDiceSystems,
  createCharacterFolder, renameCharacterFolder, deleteCharacterFolder, assignCharacterFolder,
  createMusicFolder, renameMusicFolder, deleteMusicFolder, assignMusicTrackFolder,
  createJournalFolder, renameJournalFolder, deleteJournalFolder, assignJournalNoteFolder,
} from './store.js';
import { canAccessNote, canAccessScene, canManageScene, getScene, httpError, musicTrackSummary, projectCharacter, projectNote, projectTemplate } from './roomModel.js';
import { rollFormula } from './dice.js';
import { DEFAULT_ROOM_ID, createSeedRoom } from './seed.js';
import { bootstrapAdmin, registerCampaign, listCampaigns, flushAuth, userCanAccessCampaign, ensureCampaignForAccess, ensureUserCampaignMembership, isCampaignGm, isValidDiceColor, setUserDiceColor, getCampaign, getCampaignTemplate, getCampaignMember, listCampaignMembers, listTemplates, findTemplate, listUsers, setCampaignMembers, setCampaignTemplates, setCampaignListener, generateCampaignInvite, revokeCampaignInvite, getCampaignInvite, resolveInviteToken, redeemCampaignInvite, createUser, createSession, authenticate } from './auth.js';
import { authRouter, adminRouter, requireCampaignAccess, requireAuth, userFromToken, extractToken } from './authRoutes.js';
import { handleJournalYjsUpgrade, destroyJournalDoc, flushJournalCollab, revokeUnauthorizedJournalClients } from './journalCollab.js';
import { saveRoomUpload, getRoomUpload } from './uploads.js';
import { importJournal } from './journalImport.js';

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const port = Number(process.env.PORT || 3001);
const apiKey = process.env.API_KEY || '';
const roomClients = new Map();
const colors = ['#d7b46a', '#7f9fb2', '#9b87b8', '#7dbb9b', '#d47b6d', '#c58ab5'];
const GM_DICE_COLOR = '#d7b46a';
// Palette des couleurs de dés : l'index 0 est réservé au Maître du jeu.
const DICE_COLORS = ['#d7b46a', '#7f9fb2', '#9b87b8', '#7dbb9b', '#d47b6d', '#c58ab5', '#5b8dd9', '#4fb3a9', '#c96f4a', '#8fbf6f'];

// Petit hash de string (FNV-1a 32 bits) pour le repli déterministe de couleur.
function hashSimple(text) {
  let hash = 0x811c9dc5;
  for (const char of String(text ?? '')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

// Couleur de dés assignée à la connexion, AVANT l'ajout de la présence à la
// room : les couleurs « utilisées » ne comptent que les présences existantes.
// (a) préférence persistée valide, (b) couleur réservée au MJ,
// (c) première teinte de palette libre (index 0 sauté), (d) repli par hash.
function assignDiceColor(room, user, fallbackId) {
  if (user && isValidDiceColor(user.diceColor)) return user.diceColor.toLowerCase();
  if (!user) {
    // Accès par clé API : aucun compte à persister, teinte de palette aléatoire.
    return DICE_COLORS[1 + Math.floor(Math.random() * (DICE_COLORS.length - 1))];
  }
  if (isCampaignGm(user, room)) return GM_DICE_COLOR;
  const used = new Set();
  for (const existing of roomClients.get(room)?.values() || []) used.add(existing.diceColor);
  const available = DICE_COLORS.slice(1).find((color) => !used.has(color));
  if (available) return available;
  return DICE_COLORS[1 + (Number(Math.abs(hashSimple(user.id || fallbackId))) % (DICE_COLORS.length - 1))];
}

// --- Bootstrap de l'authentification ---------------------------------------

const { user: adminUser, generatedPassword } = bootstrapAdmin();
registerCampaign({ id: DEFAULT_ROOM_ID, name: createSeedRoom(DEFAULT_ROOM_ID).name });
// L'administrateur bootstrap est membre de la campagne de démonstration.
ensureUserCampaignMembership(adminUser.id, DEFAULT_ROOM_ID);
// Migration des fiches vers la version courante de leur template (à la lecture
// comme à l'édition) : le catalogue est injecté avant le préchargement des salles.
setTemplateCatalogProvider(findTemplate);
// Les associations/mises à jour de templates modifient les systèmes de dés des
// salles concernées (auth.js) : on diffuse l'état aux clients connectés.
setCampaignListener((campaignId) => broadcastCampaignState(campaignId));
for (const campaign of listCampaigns()) getRoom(campaign.id);

if (generatedPassword) {
  console.log('='.repeat(64));
  console.log('PREMIER DÉMARRAGE — compte administrateur créé');
  console.log(`  Login    : ${adminUser.login}`);
  console.log(`  Mot de passe : ${generatedPassword}`);
  console.log('Notez ce mot de passe : il ne sera plus affiché.');
  console.log('='.repeat(64));
} else {
  console.log(`Compte administrateur : ${adminUser.login}`);
}

app.use(cors());
app.use(express.json({ limit: '15mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'hugginn-api', storage: DATA_DIR, time: new Date().toISOString() }));
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);

const roomId = (req) => req.params.roomId || DEFAULT_ROOM_ID;
const cleanText = (value, max = 2000) => String(value || '').trim().slice(0, max);
const requestedSceneId = (req) => typeof req.query.scene === 'string' && req.query.scene ? req.query.scene : null;
const requestIsGm = (req) => isCampaignGm(req.user, roomId(req));

function projectRequestRoom(req, sceneId = requestedSceneId(req), allowFallback = false) {
  return getRoomForUser(roomId(req), req.user, {
    sceneId,
    fullAccess: Boolean(req.apiKeyAccess),
    allowFallback,
    isGm: requestIsGm(req),
  });
}

function sceneForRequest(req, sceneId = requestedSceneId(req)) {
  const state = getRoom(roomId(req));
  const scene = getScene(state, sceneId || state.activeSceneId);
  if (!canAccessScene(req.user, scene, Boolean(req.apiKeyAccess), requestIsGm(req))) {
    throw httpError(404, 'Scène introuvable');
  }
  return scene;
}

function requireSceneManager(req, scene) {
  if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  if (!canManageScene(req.user, scene, false, true)) throw httpError(404, 'Scène introuvable');
}

/** Champs de visibilité d'un journal (réservés au MJ) : valide le payload et
 * retourne un patch prêt à fusionner. Les joueurs autorisés doivent être
 * membres de la campagne. */
function noteVisibilityFields(room, isGm, body) {
  const source = body && typeof body === 'object' ? body : {};
  const hasVisibility = Object.prototype.hasOwnProperty.call(source, 'visibility');
  const hasAllowed = Object.prototype.hasOwnProperty.call(source, 'allowedUserIds');
  if (!hasVisibility && !hasAllowed) return {};
  if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
  const patch = {};
  if (hasVisibility) {
    if (source.visibility !== 'public' && source.visibility !== 'private') {
      throw httpError(400, 'Visibilité invalide : « public » ou « private » attendu');
    }
    patch.visibility = source.visibility;
  }
  if (hasAllowed) {
    if (!Array.isArray(source.allowedUserIds)) throw httpError(400, 'allowedUserIds doit être une liste d’identifiants de joueurs');
    const memberIds = new Set(listCampaignMembers(room).map((member) => member.id));
    const ids = [...new Set(source.allowedUserIds.map((id) => String(id).trim()).filter(Boolean))];
    for (const id of ids) {
      if (!memberIds.has(id)) throw httpError(400, 'Ce joueur n’est pas membre de la campagne');
    }
    patch.allowedUserIds = ids;
  }
  return patch;
}

/** Ferme les canaux Yjs d'un journal dont l'accès vient d'être retiré. */
function revokeNoteJournalAccess(room, noteId) {
  revokeUnauthorizedJournalClients(room, noteId, (access) => {
    let note;
    try { note = getNote(room, noteId); } catch { return false; }
    return canAccessNote(access.user || null, note, Boolean(access.fullAccess), isCampaignGm(access.user, room));
  });
}

// --- Présence et diffusion temps réel, propres à chaque scène ---------------

function presenceFor(room, sceneId) {
  return [...(roomClients.get(room)?.entries() || [])]
    .filter(([client]) => client.sceneId === sceneId)
    .map(([, { id, userId, name, role, avatar, color, diceColor, cursor }]) => ({ id, userId, name, role, avatar, color, diceColor, cursor, sceneId }));
}

function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function sendState(ws, notifySceneChange = false) {
  const previousSceneId = ws.sceneId;
  const state = getRoomForUser(ws.room, ws.user, {
    sceneId: previousSceneId,
    fullAccess: Boolean(ws.fullAccess),
    allowFallback: true,
    isGm: isCampaignGm(ws.user, ws.room),
  });
  ws.sceneId = state.sceneId;
  const presence = roomClients.get(ws.room)?.get(ws);
  if (presence) presence.sceneId = state.sceneId;
  if (notifySceneChange && previousSceneId !== state.sceneId) {
    send(ws, { type: 'scene:changed', sceneId: state.sceneId, sceneName: state.scene, reason: 'visibility' });
  }
  // `ack` = dernière séquence de mutation (element:update / elements:patch) que
  // CE client a fait traiter avec succès. Le client s'en sert pour ne pas laisser
  // l'écho de ses propres envois écraser ses patchs optimistes pas encore confirmés.
  send(ws, { type: 'state', state, ack: ws.lastSeq || 0 });
}

function broadcastState(room, sceneId = null, notifySceneChange = false) {
  for (const client of roomClients.get(room)?.keys() || []) {
    if (sceneId && client.sceneId !== sceneId) continue;
    sendState(client, notifySceneChange);
  }
}

function broadcastCampaignState(room) {
  broadcastState(room, null, true);
}

function broadcastPresence(room) {
  for (const client of roomClients.get(room)?.keys() || []) {
    send(client, { type: 'presence', presence: presenceFor(room, client.sceneId) });
  }
}

function broadcastScene(room, sceneId, message, except) {
  for (const client of roomClients.get(room)?.keys() || []) {
    if (client !== except && client.sceneId === sceneId) send(client, message);
  }
}

function joinClientScene(ws, sceneId, reason = 'navigation') {
  const state = getRoom(ws.room);
  const scene = getScene(state, sceneId);
  const isGm = isCampaignGm(ws.user, ws.room);
  if (!canAccessScene(ws.user, scene, Boolean(ws.fullAccess), isGm)) throw httpError(404, 'Scène introuvable');
  ws.sceneId = scene.id;
  const presence = roomClients.get(ws.room)?.get(ws);
  if (presence) presence.sceneId = scene.id;
  send(ws, { type: 'scene:changed', sceneId: scene.id, sceneName: scene.name, reason });
  sendState(ws);
  broadcastPresence(ws.room);
}

function moveAllClientsToScene(room, sceneId, activatedBy) {
  const state = getRoom(room);
  const scene = getScene(state, sceneId);
  for (const client of roomClients.get(room)?.keys() || []) {
    const clientIsGm = isCampaignGm(client.user, room);
    if (!canAccessScene(client.user, scene, Boolean(client.fullAccess), clientIsGm)) continue;
    client.sceneId = scene.id;
    const presence = roomClients.get(room)?.get(client);
    if (presence) presence.sceneId = scene.id;
    send(client, { type: 'scene:activated', sceneId: scene.id, sceneName: scene.name, by: activatedBy });
    sendState(client);
  }
  broadcastPresence(room);
}

function sceneForSocket(ws, sceneId) {
  const id = sceneId || ws.sceneId;
  if (!id) throw httpError(400, 'Aucune scène sélectionnée');
  const scene = getScene(getRoom(ws.room), id);
  if (!canAccessScene(ws.user, scene, Boolean(ws.fullAccess), isCampaignGm(ws.user, ws.room))) throw httpError(404, 'Scène introuvable');
  return scene;
}

// --- Liens d'invitation publics ---------------------------------------------
// Ces routes sont volontairement hors du middleware requireCampaignAccess :
// le jeton d'invitation EST l'autorisation. Toute personne possédant le lien
// peut consulter les infos publiques, créer un compte ou se connecter, puis
// être associée automatiquement à la campagne cible.

/** Crée le personnage configuré par l'invitation si le nouvel arrivant n'en a pas déjà un. */
function maybeCreateInviteCharacter(redeemed, user) {
  if (!redeemed.createCharacter || !redeemed.templateId || redeemed.alreadyMember) return null;
  const room = getRoom(redeemed.campaignId);
  if (room.characters.some((c) => c.ownerId === user.id)) return null;
  try {
    const template = getCampaignTemplate(redeemed.campaignId, redeemed.templateId);
    const character = createCharacter(redeemed.campaignId, template, {
      name: user.displayName,
      player: user.displayName,
      ownerId: user.id,
    });
    broadcastCampaignState(redeemed.campaignId);
    return character;
  } catch {
    return null; // template retiré ou invalide entre-temps : on ignore la création
  }
}

app.get('/api/invite/:token', (req, res, next) => {
  try {
    const invite = resolveInviteToken(req.params.token);
    if (!invite) throw httpError(404, 'Lien d’invitation invalide ou expiré');
    res.json(invite);
  } catch (error) { next(error); }
});

app.post('/api/invite/:token/register', (req, res, next) => {
  try {
    if (!resolveInviteToken(req.params.token)) throw httpError(404, 'Lien d’invitation invalide ou expiré');
    const created = createUser({
      displayName: req.body?.displayName,
      login: req.body?.login,
      password: req.body?.password,
      role: 'user',
    });
    const session = createSession(created.user.id);
    const redeemed = redeemCampaignInvite(req.params.token, created.user.id);
    const character = maybeCreateInviteCharacter(redeemed, created.user);
    res.status(201).json({
      token: session.token,
      user: created.user,
      generatedPassword: created.generatedPassword,
      campaignId: redeemed.campaignId,
      campaignName: redeemed.campaignName,
      characterId: character?.id ?? null,
    });
  } catch (error) { next(error); }
});

app.post('/api/invite/:token/login', (req, res, next) => {
  try {
    if (!resolveInviteToken(req.params.token)) throw httpError(404, 'Lien d’invitation invalide ou expiré');
    const user = authenticate(req.body?.login, req.body?.password);
    if (!user) throw httpError(401, 'Login ou mot de passe incorrect');
    const session = createSession(user.id);
    const redeemed = redeemCampaignInvite(req.params.token, user.id);
    const character = maybeCreateInviteCharacter(redeemed, user);
    res.json({
      token: session.token,
      user,
      campaignId: redeemed.campaignId,
      campaignName: redeemed.campaignName,
      characterId: character?.id ?? null,
    });
  } catch (error) { next(error); }
});

// Utilisateur déjà connecté qui ouvre le lien : simple association à la campagne.
app.post('/api/invite/:token/redeem', requireAuth, (req, res, next) => {
  try {
    const redeemed = redeemCampaignInvite(req.params.token, req.user.id);
    const character = maybeCreateInviteCharacter(redeemed, req.user);
    res.json({
      campaignId: redeemed.campaignId,
      campaignName: redeemed.campaignName,
      characterId: character?.id ?? null,
    });
  } catch (error) { next(error); }
});

// --- Salles : authentification + accès à la campagne requis -----------------

const campaignAccess = requireCampaignAccess(apiKey);
app.use('/api/rooms', campaignAccess);

app.get('/api/rooms', (req, res) => {
  const all = listCampaigns();
  const visible = all.filter((campaign) => req.apiKeyAccess || userCanAccessCampaign(req.user, campaign.id));
  res.json(visible.map((campaign) => getRoomForUser(campaign.id, req.user, { fullAccess: Boolean(req.apiKeyAccess), allowFallback: true, isGm: isCampaignGm(req.user, campaign.id) })));
});

// --- Scènes -----------------------------------------------------------------

app.get('/api/rooms/:roomId/scenes', (req, res, next) => {
  try {
    const room = projectRequestRoom(req, null, true);
    res.json({ activeSceneId: room.activeSceneId, sceneId: room.sceneId, scenes: room.scenes });
  } catch (error) { next(error); }
});

app.post('/api/rooms/:roomId/scenes', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const scene = createScene(roomId(req), req.body || {}, req.user.id);
    broadcastCampaignState(roomId(req));
    res.status(201).json(scene);
  } catch (error) { next(error); }
});

app.patch('/api/rooms/:roomId/scenes/:sceneId', (req, res, next) => {
  try {
    const scene = sceneForRequest(req, req.params.sceneId);
    requireSceneManager(req, scene);
    const updated = updateScene(roomId(req), scene.id, req.body || {}, req.user.id);
    broadcastCampaignState(roomId(req));
    broadcastPresence(roomId(req));
    res.json(updated);
  } catch (error) { next(error); }
});

app.post('/api/rooms/:roomId/scenes/:sceneId/activate', (req, res, next) => {
  try {
    const scene = sceneForRequest(req, req.params.sceneId);
    requireSceneManager(req, scene);
    const activated = activateScene(roomId(req), scene.id);
    moveAllClientsToScene(roomId(req), scene.id, req.user.displayName);
    res.json(projectRequestRoom(req, activated.id));
  } catch (error) { next(error); }
});

app.delete('/api/rooms/:roomId/scenes/:sceneId', (req, res, next) => {
  try {
    const scene = sceneForRequest(req, req.params.sceneId);
    requireSceneManager(req, scene);
    const result = deleteScene(roomId(req), scene.id);
    for (const noteId of result.deletedNoteIds || []) destroyJournalDoc(roomId(req), noteId);
    // La diffusion notifie les clients qui consultaient la scène supprimée :
    // le repli de projectRoom les replace sur la scène active ou la première
    // scène accessible, avec un message scene:changed.
    broadcastCampaignState(roomId(req));
    broadcastPresence(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});

// --- Tableau blanc de la scène courante ou de ?scene=<id> -------------------

app.get('/api/rooms/:roomId', (req, res, next) => {
  try { res.json(projectRequestRoom(req)); } catch (error) { next(error); }
});
app.put('/api/rooms/:roomId/board', (req, res, next) => {
  try {
    const scene = sceneForRequest(req);
    const patch = { ...(req.body || {}) };
    // La couleur de fond se règle dans la configuration de scène (MJ) ;
    // les joueurs collaborent sur la grille et les dimensions du board.
    if (!requestIsGm(req)) delete patch.backgroundColor;
    updateBoard(roomId(req), patch, scene.id);
    broadcastState(roomId(req), scene.id);
    res.json(projectRequestRoom(req, scene.id));
  } catch (error) { next(error); }
});
app.post('/api/rooms/:roomId/elements', (req, res, next) => {
  try {
    const scene = sceneForRequest(req);
    const element = addElement(roomId(req), req.body || {}, scene.id, req.user?.displayName);
    broadcastState(roomId(req), scene.id);
    res.status(201).json(element);
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/elements/:elementId', (req, res, next) => {
  try {
    const scene = sceneForRequest(req);
    const element = updateElement(roomId(req), req.params.elementId, req.body || {}, scene.id);
    broadcastState(roomId(req), scene.id);
    res.json(element);
  } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/elements/:elementId', (req, res, next) => {
  try {
    const scene = sceneForRequest(req);
    const result = deleteElement(roomId(req), req.params.elementId, scene.id);
    if (result.deletedNoteId) destroyJournalDoc(roomId(req), result.deletedNoteId);
    broadcastState(roomId(req), scene.id);
    res.json(result);
  } catch (error) { next(error); }
});
app.put('/api/rooms/:roomId/elements', (req, res, next) => {
  try {
    const scene = sceneForRequest(req);
    const result = replaceElements(roomId(req), req.body?.elements, scene.id);
    for (const noteId of result.deletedNoteIds || []) destroyJournalDoc(roomId(req), noteId);
    broadcastState(roomId(req), scene.id);
    res.json(projectRequestRoom(req, scene.id));
  } catch (error) { next(error); }
});

// --- Images du board (fichiers sur disque) -----------------------------------
// Les images importées sont enregistrées sous DATA_DIR/uploads/<salle>/ et
// référencées par une URL standard dans les éléments : le JSON de la salle et
// les diffusions temps réel ne transportent plus les data URL volumineuses.
// La route GET accepte le jeton en query (?token=) car une balise <img> ne
// peut pas poser d'en-tête Authorization (voir extractToken).

app.post('/api/rooms/:roomId/uploads', (req, res, next) => {
  try {
    res.status(201).json(saveRoomUpload(DATA_DIR, roomId(req), req.body || {}));
  } catch (error) { next(error); }
});

app.get('/api/rooms/:roomId/uploads/:fileName', (req, res, next) => {
  try {
    const { filePath, mimeType } = getRoomUpload(DATA_DIR, roomId(req), req.params.fileName);
    res.set({
      'Content-Type': mimeType,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      // Un SVG peut embarquer du JavaScript : aucun script ne s'exécute, même
      // si le fichier est ouvert directement dans le navigateur.
      ...(mimeType === 'image/svg+xml' ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } : {}),
    });
    res.sendFile(filePath);
  } catch (error) { next(error); }
});

// --- Données partagées par toute la campagne ---------------------------------

app.post('/api/rooms/:roomId/messages', (req, res, next) => {
  try {
    const text = cleanText(req.body?.text);
    if (!text) return res.status(400).json({ error: 'Le message ne peut pas être vide' });
    const user = req.body || {};
    const message = addMessage(roomId(req), { author: cleanText(user.author, 60) || 'Aventurier', avatar: cleanText(user.avatar, 500), color: cleanText(user.color, 30), text });
    broadcastCampaignState(roomId(req)); res.status(201).json(message);
  } catch (error) { next(error); }
});
app.post('/api/rooms/:roomId/rolls', (req, res, next) => {
  try {
    const result = rollFormula(req.body?.formula, { systems: getRoom(roomId(req)).diceSystems });
    const user = req.body || {};
    const diceColor = isValidDiceColor(req.body?.diceColor)
      ? String(req.body.diceColor).toLowerCase()
      : (req.user?.diceColor && isValidDiceColor(req.user.diceColor) ? req.user.diceColor : GM_DICE_COLOR);
    const roll = addRoll(roomId(req), { ...result, author: cleanText(user.author, 60) || 'Aventurier', avatar: cleanText(user.avatar, 500), color: cleanText(user.color, 30), diceColor });
    broadcastCampaignState(roomId(req)); res.status(201).json(roll);
  } catch (error) { next(error); }
});
app.get('/api/rooms/:roomId/rolls', (req, res, next) => {
  try { res.json(getRoom(roomId(req)).rolls); } catch (error) { next(error); }
});
app.get('/api/rooms/:roomId/members', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    res.json(listCampaignMembers(roomId(req)));
  } catch (error) { next(error); }
});

// --- Gestion des accès et templates par le MJ -------------------------------
// Le MJ de la campagne peut associer des joueurs et des templates à sa partie,
// sans passer par l'interface d'administration globale.

app.get('/api/rooms/:roomId/available-users', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    // Tous les comptes, y compris l'administrateur : le MJ peut l'associer
    // à sa campagne comme n'importe quel joueur.
    res.json(listUsers());
  } catch (error) { next(error); }
});

app.put('/api/rooms/:roomId/members', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    res.json(setCampaignMembers(roomId(req), req.body?.userIds));
    broadcastCampaignState(roomId(req));
  } catch (error) { next(error); }
});

app.get('/api/rooms/:roomId/available-templates', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    res.json(listTemplates({ validOnly: true }));
  } catch (error) { next(error); }
});

app.put('/api/rooms/:roomId/templates', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    res.json(setCampaignTemplates(roomId(req), req.body?.templateIds));
  } catch (error) { next(error); }
});

// --- Systèmes de dés déclaratifs de la campagne (MJ) --------------------------
// Le MJ définit des systèmes de dés réutilisables (jetons « dQuelqueChose » :
// dés colorés, faces 0..N-1, formule de résultat et drapeaux sans eval).
// Les systèmes contribués par les templates associés sont gérés automatiquement.

app.put('/api/rooms/:roomId/dice-systems', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const systems = setManualDiceSystems(roomId(req), req.body?.systems);
    broadcastCampaignState(roomId(req));
    res.json(systems);
  } catch (error) { next(error); }
});

// --- Lien d'invitation de la campagne (MJ) -----------------------------------
// Le MJ génère un lien secret que les nouveaux joueurs peuvent utiliser pour
// créer un compte ou se connecter, puis rejoindre automatiquement la campagne.
// Régénérer le lien invalide l'ancien jeton.

app.get('/api/rooms/:roomId/invite', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const invite = getCampaignInvite(roomId(req));
    res.json(invite ? { ...invite, url: `/invite/${invite.token}` } : null);
  } catch (error) { next(error); }
});

app.post('/api/rooms/:roomId/invite', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const invite = generateCampaignInvite(roomId(req), {
      createCharacter: req.body?.createCharacter === true,
      templateId: req.body?.templateId ? String(req.body.templateId) : null,
    });
    res.status(201).json({ ...invite, url: `/invite/${invite.token}` });
  } catch (error) { next(error); }
});

app.delete('/api/rooms/:roomId/invite', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    revokeCampaignInvite(roomId(req));
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/rooms/:roomId/character-templates', (req, res, next) => {
  try {
    const campaign = getCampaign(roomId(req));
    if (!campaign) throw httpError(404, 'Campagne introuvable');
    const available = listTemplates({ includeSchema: true, validOnly: true });
    const isGm = requestIsGm(req);
    const templates = (campaign.templateIds || [])
      .map((id) => available.find((template) => template.id === id))
      .filter(Boolean)
      .map((template) => projectTemplate(template, req.user, isGm));
    res.json(templates);
  } catch (error) { next(error); }
});
app.post('/api/rooms/:roomId/characters', (req, res, next) => {
  try {
    if (!req.user) throw httpError(403, 'Un compte est requis pour créer un personnage');
    const isGm = requestIsGm(req);
    const template = getCampaignTemplate(roomId(req), req.body?.templateId);
    const character = createCharacter(roomId(req), template, {
      name: cleanText(req.body?.name, 80),
      player: isGm ? 'Non associé' : req.user.displayName,
      ownerId: isGm ? null : req.user.id,
    });
    broadcastCampaignState(roomId(req));
    res.status(201).json(projectCharacter(character, req.user, isGm));
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/characters/:characterId', (req, res, next) => {
  try {
    const isGm = requestIsGm(req);
    const character = updateCharacter(roomId(req), req.params.characterId, req.body || {}, { user: req.user, isGm });
    broadcastCampaignState(roomId(req));
    res.json(projectCharacter(character, req.user, isGm));
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/characters/:characterId/owner', (req, res, next) => {
  try {
    const isGm = requestIsGm(req);
    if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'ownerId')) throw httpError(400, 'ownerId est requis (ou null pour dissocier)');
    const ownerId = req.body.ownerId === null ? null : String(req.body.ownerId || '').trim();
    const owner = ownerId ? getCampaignMember(roomId(req), ownerId) : null;
    if (ownerId && !owner) throw httpError(400, 'Ce joueur n’est pas membre de la campagne');
    const character = assignCharacterOwner(roomId(req), req.params.characterId, ownerId, owner?.displayName, { user: req.user, isGm });
    broadcastCampaignState(roomId(req));
    res.json(projectCharacter(character, req.user, isGm));
  } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/characters/:characterId', (req, res, next) => {
  try {
    const isGm = requestIsGm(req);
    const result = deleteCharacter(roomId(req), req.params.characterId, { user: req.user, isGm });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});

// --- Dossiers de personnages (MJ) --------------------------------------------
// Données de campagne partagées : toute la campagne voit le rangement, seul le
// MJ le modifie. L'état plié/déplié reste un réglage local de chaque client.

app.post('/api/rooms/:roomId/character-folders', (req, res, next) => {
  try {
    const folder = createCharacterFolder(roomId(req), req.body?.name, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.status(201).json(folder);
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/character-folders/:folderId', (req, res, next) => {
  try {
    const folder = renameCharacterFolder(roomId(req), req.params.folderId, req.body?.name, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(folder);
  } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/character-folders/:folderId', (req, res, next) => {
  try {
    const result = deleteCharacterFolder(roomId(req), req.params.folderId, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});
/** Range un personnage dans un dossier (folderId) ou le retire de tout dossier (null). */
app.patch('/api/rooms/:roomId/characters/:characterId/folder', (req, res, next) => {
  try {
    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'folderId')) throw httpError(400, 'folderId est requis (ou null pour « sans dossier »)');
    const folderId = req.body.folderId === null ? null : String(req.body.folderId || '').trim();
    const result = assignCharacterFolder(roomId(req), req.params.characterId, folderId, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});
// --- Import de journals Markdown / ZIP -------------------------------------
// Un Markdown crée un journal public. Une archive crée un dossier et un
// journal par Markdown ; les images qu'elle contient sont uploadées sur disque
// et leurs références relatives sont réécrites avant la mutation atomique.
app.post('/api/rooms/:roomId/notes/import', async (req, res, next) => {
  try {
    const room = roomId(req);
    const isGm = requestIsGm(req);
    const result = await importJournal(room, req.body || {}, {
      dataDir: DATA_DIR,
      author: req.user?.displayName || cleanText(req.body?.author, 60) || 'Aventurier',
      isGm,
      // La décompression est asynchrone : recharger la session et les droits
      // avant toute écriture, au cas où le MJ ou l'appartenance aurait changé.
      reauthorize: () => {
        if (req.apiKeyAccess) return false;
        const currentUser = userFromToken(extractToken(req));
        if (!currentUser || !userCanAccessCampaign(currentUser, room)) {
          throw httpError(403, 'Vous n’avez pas accès à cette campagne');
        }
        return isCampaignGm(currentUser, room);
      },
    });
    broadcastCampaignState(room);
    res.status(201).json({
      ...result,
      notes: result.notes.map((note) => projectNote(note, isGm)),
    });
  } catch (error) { next(error); }
});

app.post('/api/rooms/:roomId/notes', (req, res, next) => {
  try {
    const room = roomId(req);
    const isGm = requestIsGm(req);
    const note = upsertNote(room, { ...(req.body || {}), ...noteVisibilityFields(room, isGm, req.body) }, req.user?.displayName, { user: req.user, isGm, fullAccess: Boolean(req.apiKeyAccess) });
    revokeNoteJournalAccess(room, note.id);
    broadcastCampaignState(room); res.status(201).json(projectNote(note, isGm));
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/notes/:noteId', (req, res, next) => {
  try {
    const room = roomId(req);
    const isGm = requestIsGm(req);
    const note = upsertNote(room, { ...(req.body || {}), id: req.params.noteId, ...noteVisibilityFields(room, isGm, req.body) }, req.user?.displayName, { user: req.user, isGm, fullAccess: Boolean(req.apiKeyAccess) });
    revokeNoteJournalAccess(room, note.id);
    broadcastCampaignState(room); res.json(projectNote(note, isGm));
  } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/notes/:noteId', (req, res, next) => {
  try {
    const isGm = requestIsGm(req);
    const result = deleteNote(roomId(req), req.params.noteId, { user: req.user, isGm, fullAccess: Boolean(req.apiKeyAccess) });
    destroyJournalDoc(roomId(req), req.params.noteId);
    broadcastCampaignState(roomId(req)); res.json(result);
  } catch (error) { next(error); }
});

// --- Dossiers de journal (MJ) -------------------------------------------------
// Même modèle que les dossiers de personnages et de musiques : données de
// campagne partagées, gestion réservée au MJ, état plié local à chaque client.

app.post('/api/rooms/:roomId/journal-folders', (req, res, next) => {
  try {
    const folder = createJournalFolder(roomId(req), req.body?.name, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.status(201).json(folder);
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/journal-folders/:folderId', (req, res, next) => {
  try {
    const folder = renameJournalFolder(roomId(req), req.params.folderId, req.body?.name, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(folder);
  } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/journal-folders/:folderId', (req, res, next) => {
  try {
    const result = deleteJournalFolder(roomId(req), req.params.folderId, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});
/** Range un bloc-note dans un dossier (folderId) ou le retire de tout dossier (null). */
app.patch('/api/rooms/:roomId/notes/:noteId/folder', (req, res, next) => {
  try {
    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'folderId')) throw httpError(400, 'folderId est requis (ou null pour « sans dossier »)');
    const folderId = req.body.folderId === null ? null : String(req.body.folderId || '').trim();
    const result = assignJournalNoteFolder(roomId(req), req.params.noteId, folderId, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});

// --- Musiques de campagne ----------------------------------------------------
// La bibliothèque et la lecture sont propres à la campagne (pas à la scène) :
// tout membre peut lister les pistes et écouter ; seul l'administrateur ajoute,
// renomme, supprime et lance la lecture. Le volume est un réglage local client.

app.get('/api/rooms/:roomId/music', (req, res, next) => {
  try {
    const state = getRoom(roomId(req));
    res.json({ tracks: state.musicTracks.map(musicTrackSummary), playback: state.musicPlayback });
  } catch (error) { next(error); }
});

app.post('/api/rooms/:roomId/music', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const track = addMusicTrack(roomId(req), req.body || {}, req.user.displayName);
    broadcastCampaignState(roomId(req));
    res.status(201).json(track);
  } catch (error) { next(error); }
});

app.patch('/api/rooms/:roomId/music/:trackId', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const track = renameMusicTrack(roomId(req), req.params.trackId, req.body?.name);
    broadcastCampaignState(roomId(req));
    res.json(track);
  } catch (error) { next(error); }
});

app.delete('/api/rooms/:roomId/music/:trackId', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const result = deleteMusicTrack(roomId(req), req.params.trackId);
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});

// --- Dossiers de musiques (MJ) ------------------------------------------------

app.post('/api/rooms/:roomId/music-folders', (req, res, next) => {
  try {
    const folder = createMusicFolder(roomId(req), req.body?.name, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.status(201).json(folder);
  } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/music-folders/:folderId', (req, res, next) => {
  try {
    const folder = renameMusicFolder(roomId(req), req.params.folderId, req.body?.name, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(folder);
  } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/music-folders/:folderId', (req, res, next) => {
  try {
    const result = deleteMusicFolder(roomId(req), req.params.folderId, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});
/** Range une piste dans un dossier (folderId) ou la retire de tout dossier (null). */
app.patch('/api/rooms/:roomId/music/:trackId/folder', (req, res, next) => {
  try {
    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'folderId')) throw httpError(400, 'folderId est requis (ou null pour « sans dossier »)');
    const folderId = req.body.folderId === null ? null : String(req.body.folderId || '').trim();
    const result = assignMusicTrackFolder(roomId(req), req.params.trackId, folderId, { isGm: requestIsGm(req) });
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});

// Streaming de la piste : le contenu audio volumineux est servi à part, jamais
// dans les projections de salle diffusées à chaque mutation.
app.get('/api/rooms/:roomId/music/:trackId/audio', (req, res, next) => {
  try {
    const track = getMusicTrackAudio(roomId(req), req.params.trackId);
    const { mimeType, base64 } = parseMusicDataUrl(track.dataUrl);
    const buffer = Buffer.from(base64, 'base64');
    res.set({
      'Content-Type': mimeType,
      'Content-Length': String(buffer.length),
      'Cache-Control': 'private, max-age=3600',
    });
    res.send(buffer);
  } catch (error) { next(error); }
});

app.put('/api/rooms/:roomId/music/playback', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const playback = setMusicPlayback(roomId(req), req.body || {}, req.user.displayName);
    broadcastCampaignState(roomId(req));
    res.json(playback);
  } catch (error) { next(error); }
});

// --- Thème graphique de la campagne ------------------------------------------
// Comme les musiques, le thème est une donnée de campagne : tout membre le
// reçoit dans la projection de salle et l'applique ; seul le MJ le change.

app.put('/api/rooms/:roomId/theme', (req, res, next) => {
  try {
    if (!requestIsGm(req)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
    const result = setRoomTheme(roomId(req), req.body || {});
    broadcastCampaignState(roomId(req));
    res.json(result);
  } catch (error) { next(error); }
});

// --- Documentation ----------------------------------------------------------

app.get('/api/openapi.json', (req, res) => res.json({
  openapi: '3.0.3',
  info: { title: 'Hugginn API', version: '0.3.0', description: 'API publique pour interagir avec les tables Hugginn.' },
  servers: [{ url: '/' }],
  paths: {
    '/api/auth/login': { post: { summary: 'Ouvrir une session (login + mot de passe)', responses: { 200: { description: 'Jeton de session et profil' } } } },
    '/api/auth/logout': { post: { summary: 'Fermer la session', responses: { 200: { description: 'Session fermée' } } } },
    '/api/auth/me': { get: { summary: 'Profil et campagnes accessibles', responses: { 200: { description: 'Utilisateur courant' } } } },
    '/api/rooms/{roomId}': { get: { summary: 'Lire la campagne et le board de la scène courante (?scene=<id> pour une autre scène)', responses: { 200: { description: 'Projection filtrée de la campagne' } } } },
    '/api/rooms/{roomId}/scenes': { get: { summary: 'Lister les scènes visibles', responses: { 200: { description: 'Scènes accessibles' } } }, post: { summary: 'Créer une scène (MJ) — { name, chapter, visibility, backgroundColor } ; backgroundColor = hex #rrggbb ou "" pour suivre la couleur du thème', responses: { 201: { description: 'Scène créée' } } } },
    '/api/rooms/{roomId}/scenes/{sceneId}': { patch: { summary: 'Modifier le nom, le chapitre, la visibilité ou la couleur de fond backgroundColor (MJ) — "" suit la couleur du thème', responses: { 200: { description: 'Scène modifiée' } } }, delete: { summary: 'Supprimer une scène et son tableau blanc (MJ) — refusé pour la dernière scène de la campagne ; si la scène était active, une autre scène publique prend le relais ; les notes des cartes qu’elle contenait sont supprimées si aucune scène restante ne les référence', responses: { 200: { description: 'Scène supprimée' } } } },
    '/api/rooms/{roomId}/scenes/{sceneId}/activate': { post: { summary: 'Activer une scène publique et déplacer tous les joueurs (MJ)', responses: { 200: { description: 'Scène activée' } } } },
    '/api/rooms/{roomId}/elements': { post: { summary: 'Ajouter un élément à la scène (jeton, note, forme, carte, dessin, cadran… ou lien : type "link" avec data.from/data.to désignant deux éléments existants)', responses: { 201: { description: 'Élément créé' } } }, put: { summary: 'Remplacer les éléments de la scène (les liens dont une extrémité disparaît sont supprimés)', responses: { 200: { description: 'Scène mise à jour' } } } },
    '/api/rooms/{roomId}/elements/{elementId}': { patch: { summary: 'Modifier un élément de la scène (pour un lien : label, color, curve, arrowFrom/arrowTo, dashed, strokeWidth, fontSize dans data)', responses: { 200: { description: 'Élément modifié' } } }, delete: { summary: 'Supprimer un élément de la scène (ses liens attachés sont supprimés en cascade)', responses: { 200: { description: 'Élément supprimé' } } } },
    '/api/rooms/{roomId}/board': { put: { summary: 'Modifier le board de la scène', responses: { 200: { description: 'Scène mise à jour' } } } },
    '/api/rooms/{roomId}/uploads': { post: { summary: 'Enregistrer une image sur disque { name, dataUrl } — data URL image/* de 10 Mo max (PNG, JPEG, WebP, GIF, SVG) ; retourne son URL standard à référencer dans un élément', responses: { 201: { description: 'Image enregistrée, URL standard retournée' } } } },
    '/api/rooms/{roomId}/uploads/{fileName}': { get: { summary: 'Servir une image uploadée (binaire, Content-Type image/*) — jeton accepté en query ?token= pour les balises <img>', responses: { 200: { description: 'Fichier image' } } } },
    '/api/rooms/{roomId}/rolls': { get: { summary: 'Historique des jets', responses: { 200: { description: 'Liste des jets' } } }, post: { summary: 'Lancer les dés { formula } — notation : 1d20, 2d6+3, 1d10+1d8 ; suffixes explosifs : « e » (sur un maximum, UNE relance ajoutée) et « E » (relance tant que le maximum sort, ex. 1d6E) ; conservation : « gN » (N meilleurs dés, ex. 3d10g1) et « lN » (N moins bons, ex. 3d10l2) ; comptage strict : « >N » et « <N » (ex. 3d10>7, 3d10<6) ; couleur imposée : « #rrggbb » en fin de groupe (ex. 1d10#ff0000) ; jeton de système de dés de la campagne (ex. dQin, dQin+2)', responses: { 201: { description: 'Résultat du jet' } } } },
    '/api/rooms/{roomId}/messages': { post: { summary: 'Publier un message de chat', responses: { 201: { description: 'Message créé' } } } },
    '/api/admin/campaigns/{campaignId}/templates': { put: { summary: 'Associer des templates à une campagne (administrateur)', responses: { 200: { description: 'Campagne et templateIds mis à jour' } } } },
    '/api/admin/campaigns/{campaignId}/gm': { put: { summary: 'Assigner ou retirer le MJ d\'une campagne { gmId } — null retire le MJ (administrateur)', responses: { 200: { description: 'Campagne avec gmId mis à jour' } } } },
    '/api/admin/templates': { get: { summary: 'Lister les templates importés (administrateur)', responses: { 200: { description: 'Templates avec validité et métadonnées' } } }, post: { summary: 'Importer un template (administrateur)', responses: { 201: { description: 'Template créé' } } } },
    '/api/admin/templates/{templateId}': { get: { summary: 'Lire un template pour édition (administrateur)', responses: { 200: { description: 'Template avec schéma validé (valid: true), ou schéma stocké brut avec valid: false et validationError si invalide — reste éditable pour correction' } } }, put: { summary: 'Mettre à jour un template (administrateur)', responses: { 200: { description: 'Template mis à jour' } } }, delete: { summary: 'Supprimer un template (administrateur)', responses: { 200: { description: 'Template supprimé' } } } },
    '/api/rooms/{roomId}/members': { get: { summary: 'Lister les joueurs de la campagne (MJ)', responses: { 200: { description: 'Membres associables aux personnages' } } }, put: { summary: 'Remplacer les membres de la campagne { userIds } (MJ)', responses: { 200: { description: 'Membres mis à jour' } } } },
    '/api/rooms/{roomId}/available-users': { get: { summary: 'Lister tous les comptes associables à la campagne (MJ)', responses: { 200: { description: 'Utilisateurs hors administrateur global' } } } },
    '/api/rooms/{roomId}/available-templates': { get: { summary: 'Lister tous les templates valides du catalogue (MJ)', responses: { 200: { description: 'Templates valides' } } } },
    '/api/rooms/{roomId}/templates': { put: { summary: 'Remplacer les templates associés à la campagne { templateIds } (MJ) — les systèmes de dés déclarés par ces templates sont ajoutés/retirés automatiquement', responses: { 200: { description: 'Templates mis à jour' } } } },
    '/api/rooms/{roomId}/dice-systems': { put: { summary: 'Remplacer les systèmes de dés saisies par le MJ { systems } (MJ) — définition déclarative : id (jeton « d… »), label, dice[{ role, count, sides, min, color, label }], result (formule sans eval sur les rôles), flags[{ id, label, when }]', responses: { 200: { description: 'Liste complète des systèmes de la campagne (manuels + templates)' } } } },
    '/api/rooms/{roomId}/invite': { get: { summary: 'Lire le lien d’invitation courant (MJ)', responses: { 200: { description: 'Lien actif ou null' } } }, post: { summary: 'Générer/régénérer le lien d’invitation { createCharacter, templateId } — invalide l’ancien (MJ)', responses: { 201: { description: 'Jeton secret et URL du lien' } } }, delete: { summary: 'Révoquer le lien d’invitation (MJ)', responses: { 200: { description: 'Lien révoqué' } } } },
    '/api/invite/{token}': { get: { summary: 'Infos publiques d’une invitation (sans auth)', responses: { 200: { description: 'Campagne, création de personnage, template' }, 404: { description: 'Lien invalide ou expiré' } } } },
    '/api/invite/{token}/register': { post: { summary: 'Créer un compte via une invitation et rejoindre la campagne', responses: { 201: { description: 'Session, utilisateur, campagne, personnage éventuel' } } } },
    '/api/invite/{token}/login': { post: { summary: 'Se connecter via une invitation et rejoindre la campagne', responses: { 200: { description: 'Session, campagne, personnage éventuel' } } } },
    '/api/invite/{token}/redeem': { post: { summary: 'Rejoindre la campagne via une invitation (utilisateur déjà connecté)', responses: { 200: { description: 'Campagne rejointe, personnage éventuel' } } } },
    '/api/rooms/{roomId}/character-templates': { get: { summary: 'Lister les templates associés à la campagne', responses: { 200: { description: 'Templates associés avec leur schéma projeté selon les droits' } } } },
    '/api/rooms/{roomId}/characters': { post: { summary: 'Créer un personnage depuis un template associé', responses: { 201: { description: 'Personnage créé et associé à son créateur joueur' } } } },
    '/api/rooms/{roomId}/characters/{characterId}': { patch: { summary: 'Modifier une fiche (valeurs, états actifs, avatar, statut) par son propriétaire ou le MJ', responses: { 200: { description: 'Personnage modifié' } } }, delete: { summary: 'Supprimer un personnage (MJ)', responses: { 200: { description: 'Personnage supprimé' } } } },
    '/api/rooms/{roomId}/characters/{characterId}/owner': { patch: { summary: 'Associer ou dissocier un personnage (MJ)', responses: { 200: { description: 'Association ownerId mise à jour' } } } },
    '/api/rooms/{roomId}/characters/{characterId}/folder': { patch: { summary: 'Ranger un personnage dans un dossier { folderId } ou le retirer de tout dossier { folderId: null } (MJ)', responses: { 200: { description: 'Rangement mis à jour' } } } },
    '/api/rooms/{roomId}/character-folders': { post: { summary: 'Créer un dossier de personnages { name } (MJ)', responses: { 201: { description: 'Dossier créé' } } } },
    '/api/rooms/{roomId}/character-folders/{folderId}': { patch: { summary: 'Renommer un dossier de personnages { name } (MJ)', responses: { 200: { description: 'Dossier renommé' } } }, delete: { summary: 'Supprimer un dossier de personnages — ses personnages redeviennent « sans dossier » (MJ)', responses: { 200: { description: 'Dossier supprimé' } } } },
    '/api/rooms/{roomId}/music-folders': { post: { summary: 'Créer un dossier de musiques { name } (MJ)', responses: { 201: { description: 'Dossier créé' } } } },
    '/api/rooms/{roomId}/music-folders/{folderId}': { patch: { summary: 'Renommer un dossier de musiques { name } (MJ)', responses: { 200: { description: 'Dossier renommé' } } }, delete: { summary: 'Supprimer un dossier de musiques — ses pistes redeviennent « sans dossier » (MJ)', responses: { 200: { description: 'Dossier supprimé' } } } },
    '/api/rooms/{roomId}/music/{trackId}/folder': { patch: { summary: 'Ranger une piste dans un dossier { folderId } ou la retirer de tout dossier { folderId: null } (MJ)', responses: { 200: { description: 'Rangement mis à jour' } } } },
    '/api/rooms/{roomId}/notes/import': { post: { summary: 'Importer un journal Markdown { name, content } ou une archive ZIP { name, dataUrl } — le ZIP (MJ) crée un dossier, un journal par Markdown et uploade les images en réécrivant leurs références', responses: { 201: { description: 'Journals importés, dossier éventuel et nombre d’images' }, 400: { description: 'Fichier ou archive invalide' }, 403: { description: 'Import ZIP réservé au MJ' } } } },
    '/api/rooms/{roomId}/notes': { post: { summary: 'Créer un bloc-note collaboratif du journal (visibility « public »/« private » et allowedUserIds : MJ uniquement)', responses: { 201: { description: 'Note créée' } } } },
    '/api/rooms/{roomId}/notes/{noteId}': { patch: { summary: 'Modifier un bloc-note du journal (titre, contenu ; visibilité et joueurs autorisés : MJ) — 404 si le journal privé n’est pas accessible', responses: { 200: { description: 'Note modifiée' } } }, delete: { summary: 'Supprimer un bloc-note du journal — 404 si le journal privé n’est pas accessible', responses: { 200: { description: 'Note supprimée' } } } },
    '/api/rooms/{roomId}/notes/{noteId}/folder': { patch: { summary: 'Ranger un bloc-note dans un dossier de journal { folderId } ou le retirer de tout dossier { folderId: null } (MJ) — refusé pour les notes de cartes', responses: { 200: { description: 'Rangement mis à jour' } } } },
    '/api/rooms/{roomId}/journal-folders': { post: { summary: 'Créer un dossier de journal { name } (MJ)', responses: { 201: { description: 'Dossier créé' } } } },
    '/api/rooms/{roomId}/journal-folders/{folderId}': { patch: { summary: 'Renommer un dossier de journal { name } (MJ)', responses: { 200: { description: 'Dossier renommé' } } }, delete: { summary: 'Supprimer un dossier de journal — ses notes redeviennent « sans dossier » (MJ)', responses: { 200: { description: 'Dossier supprimé' } } } },
    '/api/rooms/{roomId}/music': { get: { summary: 'Lister les musiques de la campagne (métadonnées) et la lecture en cours', responses: { 200: { description: 'Pistes et lecture courante' } } }, post: { summary: 'Ajouter une musique { name, dataUrl } — data URL audio/* de 10 Mo max (MJ)', responses: { 201: { description: 'Musique ajoutée' } } } },
    '/api/rooms/{roomId}/music/{trackId}': { patch: { summary: 'Renommer une musique (MJ)', responses: { 200: { description: 'Musique renommée' } } }, delete: { summary: 'Supprimer une musique (MJ) — arrête la lecture si la piste était diffusée', responses: { 200: { description: 'Musique supprimée' } } } },
    '/api/rooms/{roomId}/music/{trackId}/audio': { get: { summary: 'Streamer le contenu audio d\'une piste (binaire, Content-Type audio/*)', responses: { 200: { description: 'Fichier audio' } } } },
    '/api/rooms/{roomId}/music/playback': { put: { summary: 'Lancer ou arrêter la lecture diffusée à toute la campagne { trackId, playing } (MJ)', responses: { 200: { description: 'Lecture mise à jour' } } } },
    '/api/rooms/{roomId}/theme': { put: { summary: 'Appliquer un thème graphique à toute la campagne (MJ) — { theme?, custom? } ; theme = standard, fantasy, scifi, cyberpunk ou belle-epoque (change de thème et réinitialise la personnalisation) ; custom = surcharges des couleurs de base du thème courant { bg, panel, accent, text… } en hex, null pour effacer', responses: { 200: { description: 'Thème appliqué' } } } },
  },
}));
app.get('/api/docs', (req, res) => res.type('html').send(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>API Hugginn</title><style>body{background:#11131a;color:#eee;font:15px system-ui;max-width:900px;margin:50px auto;padding:0 24px;line-height:1.6}code,pre{background:#222633;color:#d7b46a;padding:3px 7px;border-radius:5px}pre{padding:18px;overflow:auto}a{color:#b99cff}</style></head><body><h1>Hugginn API</h1><p>API REST pour lire et modifier une table. La salle de démonstration est <code>aldor</code>.</p><h2>Authentification</h2><pre>POST /api/auth/login   { "login": "...", "password": "..." }\nGET  /api/auth/me      (en-tête Authorization: Bearer &lt;jeton&gt;)</pre><p>Les routes <code>/api/rooms/*</code> exigent une session ayant accès à la campagne, ou la clé <code>x-api-key</code>. Les scènes privées ne sont projetées que pour le MJ qui les a créées. Les droits d'administration dans une campagne appartiennent au MJ assigné à celle-ci (<code>campaign.gmId</code>) ; à défaut, l'administrateur global les conserve.</p><h2>Rôles</h2><p>Trois rôles : <strong>administrateur</strong> (gestion globale : utilisateurs, campagnes, templates, assignation des MJ), <strong>MJ</strong> (tous les droits d'administration dans sa campagne), <strong>joueur</strong> (participation simple). Dans la campagne d'un autre MJ, l'administrateur est simple joueur.</p><h2>Scènes</h2><pre>GET    /api/rooms/aldor/scenes\nPOST   /api/rooms/aldor/scenes\nPATCH  /api/rooms/aldor/scenes/{id}\nDELETE /api/rooms/aldor/scenes/{id}\nPOST   /api/rooms/aldor/scenes/{id}/activate\nGET    /api/rooms/aldor?scene={id}</pre><p>Spécification OpenAPI : <a href="/api/openapi.json">/api/openapi.json</a></p></body></html>`));

app.use((error, req, res, next) => {
  console.error(error);
  res.status(error.status || 500).json({ error: error.message || 'Erreur interne du serveur' });
});

// --- WebSocket authentifié ---------------------------------------------------

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const journalYjsMatch = url.pathname.match(/^\/yjs\/([a-zA-Z0-9-]{1,64})$/);
  if (url.pathname !== '/ws' && !journalYjsMatch) { socket.destroy(); return; }

  const room = url.searchParams.get('room') || DEFAULT_ROOM_ID;
  const token = url.searchParams.get('token') || '';
  const user = userFromToken(token);
  const apiKeyOk = Boolean(apiKey) && url.searchParams.get('key') === apiKey;
  const roomValid = /^[a-zA-Z0-9_-]{1,64}$/.test(room);
  // Auto-enregistre une campagne accédée directement par URL (salle créée à la
  // volée) ; l'admin partageant le lien devient membre.
  if (roomValid && user && !apiKeyOk) ensureCampaignForAccess(room, user);
  if (!roomValid || (!apiKeyOk && (!user || !userCanAccessCampaign(user, room)))) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  // Canal collaboratif Yjs d'un journal : même authentification que /ws,
  // plus l'existence de la note dans la campagne et le droit de la voir.
  // Un journal privé n'ouvre son canal qu'au MJ et aux joueurs autorisés ;
  // les autres reçoivent un 404 qui ne révèle pas son existence.
  if (journalYjsMatch) {
    const noteId = journalYjsMatch[1];
    let note = null;
    try { note = getNote(room, noteId); } catch { note = null; }
    const isGm = isCampaignGm(user, room);
    if (!note || !canAccessNote(user, note, apiKeyOk, isGm)) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    handleJournalYjsUpgrade(request, socket, head, {
      roomId: room,
      noteId,
      access: { user, fullAccess: apiKeyOk, isGm },
      templateAware: url.searchParams.get('hugginnInit') === '1',
    });
    return;
  }

  const sceneId = url.searchParams.get('scene') || null;
  try {
    const projection = getRoomForUser(room, user, { sceneId, fullAccess: apiKeyOk, allowFallback: !sceneId, isGm: isCampaignGm(user, room) });
    request.wsSceneId = projection.sceneId;
  } catch {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  request.wsUser = user;
  request.wsFullAccess = apiKeyOk;
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
});

wss.on('connection', (ws, request) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const room = url.searchParams.get('room') || DEFAULT_ROOM_ID;
  const user = request.wsUser;
  const id = crypto.randomUUID();
  ws.room = room;
  ws.user = user;
  ws.fullAccess = request.wsFullAccess;
  ws.sceneId = request.wsSceneId;
  // Dernière séquence de mutation confirmée pour CETTE connexion (voir sendState).
  ws.lastSeq = 0;

  const hadValidDiceColor = Boolean(user && isValidDiceColor(user.diceColor));
  const diceColor = assignDiceColor(room, user, id);
  const wsIsGm = isCampaignGm(user, room);
  const presence = {
    id,
    userId: user?.id || null,
    name: cleanText(url.searchParams.get('name'), 60) || user?.displayName || 'Outil externe',
    role: cleanText(url.searchParams.get('role'), 40) || (wsIsGm ? 'Maître du jeu' : user ? 'Joueur' : 'API'),
    avatar: cleanText(url.searchParams.get('avatar'), 500) || '/avatars/lyra.svg',
    color: colors[Math.floor(Math.random() * colors.length)],
    diceColor,
    cursor: null,
    sceneId: ws.sceneId,
  };
  // Sans préférence valide, la couleur assignée est persistée pour survivre
  // aux reconnexions (jamais pour un accès par clé API, sans compte).
  if (user && !hadValidDiceColor) setUserDiceColor(user.id, diceColor);
  if (!roomClients.has(room)) roomClients.set(room, new Map());
  roomClients.get(room).set(ws, presence);

  const initial = getRoomForUser(room, user, { sceneId: ws.sceneId, fullAccess: Boolean(ws.fullAccess), allowFallback: true, isGm: wsIsGm });
  ws.sceneId = initial.sceneId;
  presence.sceneId = initial.sceneId;
  send(ws, { type: 'init', state: initial, self: presence, presence: presenceFor(room, ws.sceneId) });
  broadcastPresence(room);

  ws.on('message', (raw) => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', error: 'Message JSON invalide' }); }
    try {
      switch (message.type) {
        case 'ping': send(ws, { type: 'pong', time: Date.now() }); break;
        case 'scene:join': joinClientScene(ws, message.sceneId); break;
        case 'scene:activate': {
          const isGm = isCampaignGm(ws.user, room);
          if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
          const scene = sceneForSocket(ws, message.sceneId);
          if (!canManageScene(ws.user, scene, false, isGm)) throw httpError(404, 'Scène introuvable');
          activateScene(room, scene.id);
          moveAllClientsToScene(room, scene.id, presence.name);
          break;
        }
        case 'scene:delete': {
          const isGm = isCampaignGm(ws.user, room);
          if (!isGm) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
          const scene = sceneForSocket(ws, message.sceneId);
          if (!canManageScene(ws.user, scene, false, isGm)) throw httpError(404, 'Scène introuvable');
          const result = deleteScene(room, scene.id);
          for (const noteId of result.deletedNoteIds || []) destroyJournalDoc(room, noteId);
          broadcastCampaignState(room);
          broadcastPresence(room);
          break;
        }
        case 'cursor': {
          if (!ws.sceneId) break;
          const current = roomClients.get(room).get(ws);
          current.cursor = message.cursor && { x: Number(message.cursor.x), y: Number(message.cursor.y) };
          broadcastScene(room, ws.sceneId, { type: 'cursor', id, cursor: current.cursor }, ws);
          break;
        }
        case 'element:add': {
          const scene = sceneForSocket(ws, message.sceneId);
          addElement(room, message.element || {}, scene.id, roomClients.get(room).get(ws)?.name); broadcastState(room, scene.id); break;
        }
        case 'element:update': {
          const scene = sceneForSocket(ws, message.sceneId);
          updateElement(room, message.id, message.patch || {}, scene.id);
          // Séquence confirmée uniquement après succès : une mutation rejetée
          // (élément verrouillé…) ne doit jamais être accusée réception.
          if (Number.isFinite(message.seq) && message.seq > ws.lastSeq) ws.lastSeq = message.seq;
          broadcastState(room, scene.id); break;
        }
        case 'elements:patch': {
          const scene = sceneForSocket(ws, message.sceneId);
          patchElements(room, message.patches, scene.id);
          if (Number.isFinite(message.seq) && message.seq > ws.lastSeq) ws.lastSeq = message.seq;
          broadcastState(room, scene.id); break;
        }
        case 'element:delete': {
          const scene = sceneForSocket(ws, message.sceneId);
          const result = deleteElement(room, message.id, scene.id);
          if (result.deletedNoteId) destroyJournalDoc(room, result.deletedNoteId);
          broadcastState(room, scene.id); break;
        }
        case 'board:update': {
          const scene = sceneForSocket(ws, message.sceneId);
          const patch = { ...(message.patch || {}) };
          // Couleur de fond réservée au MJ (configuration de scène).
          if (!isCampaignGm(ws.user, room)) delete patch.backgroundColor;
          updateBoard(room, patch, scene.id); broadcastState(room, scene.id); break;
        }
        case 'elements:replace': {
          const scene = sceneForSocket(ws, message.sceneId);
          const result = replaceElements(room, message.elements, scene.id);
          for (const noteId of result.deletedNoteIds || []) destroyJournalDoc(room, noteId);
          broadcastState(room, scene.id); break;
        }
        case 'message:add': {
          const text = cleanText(message.text);
          if (!text) break;
          const author = roomClients.get(room).get(ws);
          addMessage(room, { author: author.name, avatar: author.avatar, color: author.color, text });
          broadcastCampaignState(room); break;
        }
        case 'presence:diceColor': {
          const color = cleanText(message.color, 10);
          if (!isValidDiceColor(color)) throw httpError(400, 'Couleur de dés invalide (format #rrggbb attendu)');
          const clients = roomClients.get(room);
          // Mode cible : un autre utilisateur est visé — réservé au MJ.
          // Mode soi : message.userId absent ou égal à l'utilisateur courant.
          const targetingOther = typeof message.userId === 'string' && message.userId && message.userId !== ws.user?.id;
          let targetUserId = null;
          if (targetingOther) {
            if (!isCampaignGm(ws.user, room)) throw httpError(403, 'Réservé au Maître du jeu');
            targetUserId = message.userId;
            for (const other of clients.values()) {
              if (other.userId === targetUserId) other.diceColor = color.toLowerCase();
            }
          } else {
            targetUserId = ws.user?.id || null;
            if (targetUserId) {
              // Un compte reste une seule personne dans l'interface, même avec
              // plusieurs onglets ou fiches détachées : sa couleur est commune.
              for (const other of clients.values()) {
                if (other.userId === targetUserId) other.diceColor = color.toLowerCase();
              }
            } else {
              const own = clients.get(ws);
              if (own) own.diceColor = color.toLowerCase();
            }
          }
          // Persistance du compte, que le changement vienne du joueur ou du MJ.
          if (targetUserId) setUserDiceColor(targetUserId, color);
          broadcastPresence(room);
          break;
        }
        case 'roll': {
          const author = roomClients.get(room).get(ws);
          const result = rollFormula(message.formula, { systems: getRoom(room).diceSystems });
          addRoll(room, { ...result, author: author.name, avatar: author.avatar, color: author.color, diceColor: author.diceColor || author.color });
          broadcastCampaignState(room); break;
        }
        case 'character:update': updateCharacter(room, message.id, message.patch || {}, { user: ws.user, isGm: isCampaignGm(ws.user, room) }); broadcastCampaignState(room); break;
        case 'character:delete':
          deleteCharacter(room, message.id, { user: ws.user, isGm: isCampaignGm(ws.user, room) });
          broadcastCampaignState(room);
          break;
        case 'note:upsert': {
          const author = roomClients.get(room).get(ws);
          const isGm = isCampaignGm(ws.user, room);
          const note = upsertNote(room, { ...(message.note || {}), ...noteVisibilityFields(room, isGm, message.note) }, author?.name, { user: ws.user, isGm, fullAccess: Boolean(ws.fullAccess) });
          revokeNoteJournalAccess(room, note.id);
          broadcastCampaignState(room); break;
        }
        case 'note:delete': {
          const isGm = isCampaignGm(ws.user, room);
          deleteNote(room, message.id, { user: ws.user, isGm, fullAccess: Boolean(ws.fullAccess) });
          destroyJournalDoc(room, message.id);
          broadcastCampaignState(room);
          break;
        }
        case 'music:playback': {
          if (!isCampaignGm(ws.user, room)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
          const author = roomClients.get(room).get(ws);
          setMusicPlayback(room, { trackId: message.trackId, playing: message.playing === true }, author?.name);
          broadcastCampaignState(room);
          break;
        }
        case 'music:track:delete': {
          if (!isCampaignGm(ws.user, room)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
          deleteMusicTrack(room, message.id);
          broadcastCampaignState(room);
          break;
        }
        case 'theme:set': {
          if (!isCampaignGm(ws.user, room)) throw httpError(403, 'Réservé au Maître du jeu de la campagne');
          setRoomTheme(room, { theme: message.theme, custom: message.custom });
          broadcastCampaignState(room);
          break;
        }
        default: send(ws, { type: 'error', error: 'Type de message inconnu' });
      }
    } catch (error) {
      // L'erreur porte le `seq` de la mutation fautive : le client retire ses
      // patchs optimistes correspondants et se resynchronise.
      const seq = Number.isFinite(message?.seq) ? message.seq : undefined;
      send(ws, { type: 'error', error: error.message, ...(seq !== undefined ? { seq } : {}) });
    }
  });

  ws.on('close', () => {
    const clients = roomClients.get(room);
    clients?.delete(ws);
    if (clients?.size === 0) roomClients.delete(room);
    broadcastPresence(room);
  });
});

server.listen(port, '0.0.0.0', () => console.log(`Hugginn API prête sur http://0.0.0.0:${port} — stockage: ${DATA_DIR}`));

function shutdown() { flushJournalCollab(); flush(); flushAuth(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
