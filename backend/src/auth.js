import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, syncTemplateDiceSystems } from './store.js';
import { validateSheetSchema } from '../../shared/characterSheet.js';

const AUTH_FILE = path.join(DATA_DIR, 'auth.json');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 jours
const SCRYPT_KEYLEN = 64;

const state = {
  users: [],
  sessions: [],
  campaigns: [],
  templates: [],
};

fs.mkdirSync(DATA_DIR, { recursive: true });

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    state.users = Array.isArray(saved.users) ? saved.users : [];
    state.sessions = Array.isArray(saved.sessions) ? saved.sessions : [];
    state.campaigns = Array.isArray(saved.campaigns) ? saved.campaigns.map((campaign) => ({
      ...campaign,
      templateIds: Array.isArray(campaign.templateIds) ? campaign.templateIds : [],
      gmId: typeof campaign.gmId === 'string' ? campaign.gmId : null,
      inviteToken: typeof campaign.inviteToken === 'string' ? campaign.inviteToken : null,
      inviteConfig: campaign.inviteConfig && typeof campaign.inviteConfig === 'object' ? {
        createCharacter: campaign.inviteConfig.createCharacter === true,
        templateId: typeof campaign.inviteConfig.templateId === 'string' ? campaign.inviteConfig.templateId : null,
      } : null,
    })) : [];
    state.templates = Array.isArray(saved.templates) ? saved.templates : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Lecture de auth.json:', error.message);
  }
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { flushAuth(); } catch (error) { console.error('Sauvegarde de auth.json:', error); }
  }, 120);
}

export function flushAuth() {
  clearTimeout(saveTimer);
  const temporary = `${AUTH_FILE}.${process.pid}.tmp`;
  const payload = { ...state, sessions: state.sessions.filter((s) => s.expiresAt > Date.now()) };
  fs.writeFileSync(temporary, JSON.stringify(payload, null, 2));
  fs.renameSync(temporary, AUTH_FILE);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored || '').split(':');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function publicUser(user) {
  if (!user) return null;
  const { passwordHash, ...rest } = user;
  return rest;
}

function generateLogin(base) {
  const cleaned = String(base || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  // Note: la classe ci-dessus correspond à la plage Unicode U+0300–U+036F (diacritiques).
  const root = cleaned || 'user';
  let candidate = root;
  let suffix = 1;
  while (state.users.some((user) => user.login === candidate)) {
    suffix += 1;
    candidate = `${root}-${suffix}`;
  }
  return candidate;
}

function generatePassword() {
  // Mot de passe lisible : 3 groupes de 4 caractères sans symboles ambigus.
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = (n) => Array.from(crypto.randomBytes(n)).map((b) => alphabet[b % alphabet.length]).join('');
  return `${pick(4)}-${pick(4)}-${pick(4)}`;
}

// ---------------------------------------------------------------------------
// Bootstrap du compte administrateur
// ---------------------------------------------------------------------------

export function bootstrapAdmin() {
  load();
  const login = (process.env.ADMIN_LOGIN || 'admin').trim();
  let admin = state.users.find((user) => user.role === 'admin');
  if (admin) {
    if (admin.login !== login) {
      admin.login = login;
      scheduleSave();
    }
    return { user: publicUser(admin), generatedPassword: null };
  }
  // Premier démarrage : le mot de passe est fourni par l'env ou généré puis affiché une fois.
  const envPassword = process.env.ADMIN_PASSWORD || '';
  const password = envPassword || generatePassword();
  admin = {
    id: crypto.randomUUID(),
    login,
    displayName: 'Administrateur',
    role: 'admin',
    passwordHash: hashPassword(password),
    campaignIds: [],
    createdAt: new Date().toISOString(),
  };
  state.users.push(admin);
  flushAuth();
  return { user: publicUser(admin), generatedPassword: envPassword ? null : password };
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = { token, userId, createdAt: new Date().toISOString(), expiresAt: Date.now() + SESSION_TTL_MS };
  const now = Date.now();
  state.sessions = state.sessions.filter((s) => s.expiresAt > now && s.userId !== userId);
  state.sessions.push(session);
  scheduleSave();
  return session;
}

export function getSessionUser(token) {
  if (!token) return null;
  const session = state.sessions.find((s) => s.token === token);
  if (!session || session.expiresAt < Date.now()) return null;
  const user = state.users.find((u) => u.id === session.userId);
  return user ? publicUser(user) : null;
}

export function destroySession(token) {
  state.sessions = state.sessions.filter((s) => s.token !== token);
  scheduleSave();
}

export function authenticate(login, password) {
  const user = state.users.find((u) => u.login === String(login || '').trim());
  if (!user || !verifyPassword(password, user.passwordHash)) return null;
  return publicUser(user);
}

// ---------------------------------------------------------------------------
// Utilisateurs (interface admin)
// ---------------------------------------------------------------------------

export function listUsers() {
  return state.users.map(publicUser);
}

const VALID_ROLES = new Set(['admin', 'mj', 'user']);

function normalizeRole(role) {
  return VALID_ROLES.has(role) ? role : 'user';
}

export function createUser({ login, displayName, password, role = 'user' }) {
  const finalLogin = login && String(login).trim() ? uniqueLogin(String(login).trim()) : generateLogin(displayName);
  const finalPassword = password || generatePassword();
  const user = {
    id: crypto.randomUUID(),
    login: finalLogin,
    displayName: String(displayName || finalLogin).trim().slice(0, 60),
    role: normalizeRole(role),
    passwordHash: hashPassword(finalPassword),
    campaignIds: [],
    createdAt: new Date().toISOString(),
  };
  state.users.push(user);
  scheduleSave();
  return { user: publicUser(user), generatedPassword: password ? null : finalPassword };
}

function uniqueLogin(login) {
  const cleaned = login.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').slice(0, 32);
  if (!cleaned) { const error = new Error('Login invalide'); error.status = 400; throw error; }
  if (state.users.some((user) => user.login === cleaned)) {
    const error = new Error(`Le login « ${cleaned} » existe déjà`);
    error.status = 409;
    throw error;
  }
  return cleaned;
}

export function updateUser(userId, patch) {
  const user = state.users.find((u) => u.id === userId);
  if (!user) { const error = new Error('Utilisateur introuvable'); error.status = 404; throw error; }
  let generatedPassword = null;
  if (patch.login && patch.login !== user.login) user.login = uniqueLogin(String(patch.login).trim());
  if (patch.displayName) user.displayName = String(patch.displayName).trim().slice(0, 60);
  if (patch.role && user.role !== 'admin') user.role = normalizeRole(patch.role);
  if (patch.resetPassword) {
    generatedPassword = generatePassword();
    user.passwordHash = hashPassword(generatedPassword);
    state.sessions = state.sessions.filter((s) => s.userId !== user.id);
  }
  scheduleSave();
  return { user: publicUser(user), generatedPassword };
}

// ---------------------------------------------------------------------------
// Couleur de dés (préférence persistée par utilisateur)
// ---------------------------------------------------------------------------

export function isValidDiceColor(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color);
}

export function setUserDiceColor(userId, color) {
  const user = state.users.find((u) => u.id === userId);
  if (!user) { const error = new Error('Utilisateur introuvable'); error.status = 404; throw error; }
  if (!isValidDiceColor(color)) {
    const error = new Error('Couleur de dés invalide (format #rrggbb attendu)');
    error.status = 400;
    throw error;
  }
  user.diceColor = color.toLowerCase();
  scheduleSave();
  // publicUser expose diceColor automatiquement (copie par spread sans passwordHash).
  return publicUser(user);
}

// ---------------------------------------------------------------------------
// Campagnes
// ---------------------------------------------------------------------------

/** Projection publique d'une campagne : le jeton d'invitation (secret) est retiré. */
function publicCampaign(campaign) {
  const { inviteToken, inviteConfig, ...rest } = campaign;
  return { ...rest, templateIds: [...(campaign.templateIds || [])], hasInvite: Boolean(inviteToken) };
}

export function listCampaigns() {
  return state.campaigns.map(publicCampaign);
}

export function getCampaign(campaignId) {
  return state.campaigns.find((c) => c.id === campaignId) || null;
}

export function registerCampaign({ id, name }) {
  const existing = getCampaign(id);
  if (existing) {
    existing.name = name || existing.name;
    existing.templateIds = Array.isArray(existing.templateIds) ? existing.templateIds : [];
    if (existing.gmId === undefined) existing.gmId = null;
    if (existing.inviteToken === undefined) existing.inviteToken = null;
    if (existing.inviteConfig === undefined) existing.inviteConfig = null;
    scheduleSave();
    return publicCampaign(existing);
  }
  const campaign = { id, name: name || id, templateIds: [], gmId: null, inviteToken: null, inviteConfig: null, createdAt: new Date().toISOString() };
  state.campaigns.push(campaign);
  scheduleSave();
  return publicCampaign(campaign);
}

export function createCampaign({ id, name }) {
  const cleanedId = String(id || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,64}$/.test(cleanedId)) {
    const error = new Error('Identifiant de campagne invalide (lettres, chiffres, _ et - uniquement)');
    error.status = 400;
    throw error;
  }
  if (getCampaign(cleanedId)) { const error = new Error('Cette campagne existe déjà'); error.status = 409; throw error; }
  return registerCampaign({ id: cleanedId, name: String(name || cleanedId).trim().slice(0, 80) });
}

export function updateCampaign(campaignId, patch) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  if (patch.name) campaign.name = String(patch.name).trim().slice(0, 80);
  scheduleSave();
  return publicCampaign(campaign);
}

export function deleteCampaign(campaignId) {
  const exists = getCampaign(campaignId);
  if (!exists) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  state.campaigns = state.campaigns.filter((c) => c.id !== campaignId);
  for (const user of state.users) {
    user.campaignIds = (user.campaignIds || []).filter((id) => id !== campaignId);
  }
  scheduleSave();
  return { id: campaignId };
}

export function deleteUser(userId) {
  const user = state.users.find((u) => u.id === userId);
  if (!user) { const error = new Error('Utilisateur introuvable'); error.status = 404; throw error; }
  if (user.role === 'admin') { const error = new Error('Impossible de supprimer le compte administrateur'); error.status = 400; throw error; }
  // Retirer l'utilisateur des campagnes dont il est le MJ.
  for (const campaign of state.campaigns) {
    if (campaign.gmId === userId) campaign.gmId = null;
  }
  state.users = state.users.filter((u) => u.id !== userId);
  state.sessions = state.sessions.filter((s) => s.userId !== userId);
  scheduleSave();
  return { id: userId };
}

// ---------------------------------------------------------------------------
// Association utilisateurs ↔ campagnes
// ---------------------------------------------------------------------------

export function setCampaignMembers(campaignId, userIds) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  const ids = new Set(Array.isArray(userIds) ? userIds : []);
  for (const user of state.users) {
    if (campaign.gmId === user.id) continue; // le MJ garde toujours l'accès
    const has = (user.campaignIds || []).includes(campaignId);
    if (ids.has(user.id) && !has) user.campaignIds = [...(user.campaignIds || []), campaignId];
    if (!ids.has(user.id) && has) user.campaignIds = user.campaignIds.filter((id) => id !== campaignId);
  }
  scheduleSave();
  return listUsers().filter((u) => (u.campaignIds || []).includes(campaignId));
}

export function listCampaignMembers(campaignId) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  return listUsers().filter((user) => {
    return (user.campaignIds || []).includes(campaignId) || campaign.gmId === user.id;
  });
}

export function getCampaignMember(campaignId, userId) {
  return listCampaignMembers(campaignId).find((user) => user.id === userId) || null;
}

// --- Systèmes de dés contribués par les templates associé---------------------
// Un template de fiche peut déclarer des systèmes de dés (clé `diceSystems`
// de son schéma) : ils sont copiés dans l'état de la salle de chaque campagne
// qui lui est associé, et retirés quand l'association disparaît. La diffusion
// temps réel est injectée par index.js pour éviter un cycle d'import.

let campaignListener = null;
export function setCampaignListener(listener) {
  campaignListener = typeof listener === 'function' ? listener : null;
}

function notifyCampaign(campaignId) {
  try { campaignListener?.(campaignId); } catch (error) { console.error('Diffusion campagne :', error.message); }
}

/** Systèmes de dés déclarés par les templates associés à une campagne. */
function contributedDiceSystems(campaign) {
  const contributed = [];
  for (const templateId of campaign.templateIds || []) {
    const template = state.templates.find((entry) => entry.id === templateId);
    const systems = template?.schema?.diceSystems;
    if (!Array.isArray(systems)) continue;
    for (const system of systems) {
      contributed.push({ system, templateId, templateName: String(template.name || '') });
    }
  }
  return contributed;
}

/** Réconcilie les systèmes de dés de la salle avec les templates associés.
 *  Best-effort : une salle illisible ne doit pas bloquer l'association. */
function syncCampaignDiceSystems(campaign) {
  try {
    syncTemplateDiceSystems(campaign.id, contributedDiceSystems(campaign));
    notifyCampaign(campaign.id);
  } catch (error) {
    console.error(`Synchronisation des systèmes de dés de ${campaign.id} :`, error.message);
  }
}

export function setCampaignTemplates(campaignId, templateIds) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  if (!Array.isArray(templateIds) || templateIds.length > 100) {
    const error = new Error('templateIds doit être un tableau de 100 identifiants maximum');
    error.status = 400;
    throw error;
  }
  const ids = [...new Set(templateIds.map((id) => String(id)))];
  // Valide tout avant de modifier la campagne : une association refusée est atomique.
  for (const id of ids) {
    const template = state.templates.find((entry) => entry.id === id);
    if (!template) { const error = new Error(`Template inconnu : ${id}`); error.status = 400; throw error; }
    try { validateSheetSchema(template.schema); } catch (cause) {
      const error = new Error(`Le template « ${template.name} » est invalide : ${cause.message}`);
      error.status = 400;
      throw error;
    }
  }
  campaign.templateIds = ids;
  scheduleSave();
  syncCampaignDiceSystems(campaign);
  return publicCampaign(campaign);
}

export function campaignsForUser(user) {
  if (!user) return [];
  const ids = new Set(user.campaignIds || []);
  return listCampaigns()
    .filter((campaign) => ids.has(campaign.id) || campaign.gmId === user.id)
    // « isGm » suit la même règle que les droits MJ (isCampaignGm) : le serveur
    // reste l'autorité, le client ne fait qu'afficher l'indicateur.
    .map((campaign) => ({ ...campaign, isGm: isCampaignGm(user, campaign.id) }));
}

export function userCanAccessCampaign(user, campaignId) {
  if (!user) return false;
  if ((user.campaignIds || []).includes(campaignId)) return true;
  const campaign = getCampaign(campaignId);
  return Boolean(campaign && campaign.gmId === user.id);
}

/**
 * Enregistre à la volée une campagne accédée directement par URL (la salle
 * est créée par ensureRoom côté store sans passer par l'admin). L'administrateur
 * qui partage le lien est ajouté comme membre pour conserver l'accès ; les
 * autres utilisateurs doivent être explicitement associés.
 * Met aussi à jour l'objet `user` passé (copie publique) pour que les vérifications
 * d'accès suivantes voient le nouvel appartenance.
 */
export function ensureCampaignForAccess(campaignId, user) {
  if (getCampaign(campaignId)) return;
  registerCampaign({ id: campaignId, name: campaignId });
  if (user?.role === 'admin') {
    const admin = state.users.find((u) => u.id === user.id);
    if (admin && !admin.campaignIds.includes(campaignId)) {
      admin.campaignIds = [...admin.campaignIds, campaignId];
      // Met à jour la copie publique passée en paramètre (session courante).
      user.campaignIds = [...admin.campaignIds];
      scheduleSave();
    }
  }
}

/**
 * Ajoute l'administrateur bootstrap comme membre d'une campagne s'il ne l'est
 * pas déjà (utilisé pour la campagne de démonstration au premier démarrage).
 * Ne remplace pas les membres existants.
 */
export function ensureUserCampaignMembership(userId, campaignId) {
  const user = state.users.find((u) => u.id === userId);
  if (!user) return;
  if (!(user.campaignIds || []).includes(campaignId)) {
    user.campaignIds = [...(user.campaignIds || []), campaignId];
    scheduleSave();
  }
}

/**
 * Indique si l'utilisateur est le Maître du jeu de cette campagne.
 * Le MJ est désigné par `campaign.gmId`. Tant qu'aucun MJ n'est assigné
 * (gmId null), l'administrateur conserve les droits MJ par rétrocompatibilité,
 * mais uniquement s'il est membre de la campagne. Dans la campagne d'un autre
 * MJ, l'administrateur est un simple joueur.
 */
export function isCampaignGm(user, campaignId) {
  if (!user) return false;
  const campaign = getCampaign(campaignId);
  if (!campaign) return false;
  if (!campaign.gmId) return user.role === 'admin' && (user.campaignIds || []).includes(campaignId);
  return campaign.gmId === user.id;
}

/** Assigne (ou retire, si gmId est null) le Maître du jeu d'une campagne.
 * N'importe quel utilisateur peut être assigné : son rôle passe automatiquement
 * à « mj » (et retombe à « user » si on le retire et qu'il ne dirige plus aucune campagne). */
export function setCampaignGm(campaignId, gmId) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  const normalized = gmId === null ? null : String(gmId || '').trim();
  if (gmId !== null && !normalized) { const error = new Error('MJ invalide'); error.status = 400; throw error; }
  const previousGmId = campaign.gmId;
  if (normalized) {
    const gm = state.users.find((u) => u.id === normalized);
    if (!gm) { const error = new Error('Utilisateur introuvable'); error.status = 404; throw error; }
    // Le MJ doit pouvoir accéder à la campagne.
    if (!gm.campaignIds.includes(campaignId)) gm.campaignIds = [...gm.campaignIds, campaignId];
    // Promotion automatique : un simple joueur assigné comme MJ reçoit le rôle.
    if (gm.role === 'user') gm.role = 'mj';
  }
  campaign.gmId = normalized;
  // Rétrogradation : si l'ancien MJ n'est plus MJ nulle part, il redevient joueur.
  if (previousGmId && previousGmId !== normalized) {
    const previousGm = state.users.find((u) => u.id === previousGmId);
    if (previousGm && previousGm.role === 'mj') {
      const stillGmSomewhere = state.campaigns.some((c) => c.gmId === previousGmId);
      if (!stillGmSomewhere) previousGm.role = 'user';
    }
  }
  scheduleSave();
  return publicCampaign(campaign);
}

// ---------------------------------------------------------------------------
// Liens d'invitation de campagne
// ---------------------------------------------------------------------------
// Le MJ génère un jeton aléatoire (48 caractères hex, non prédictible) associé
// à sa campagne. Régénérer un lien invalide immédiatement l'ancien. Le jeton
// ne doit jamais apparaître dans les projections publiques de campagne.

/**
 * Génère (ou régénère) le lien d'invitation d'une campagne.
 * L'ancien jeton est remplacé : les anciens liens cessent de fonctionner.
 * `config.createCharacter` + `config.templateId` : le nouvel arrivant reçoit
 * automatiquement un personnage basé sur ce template (s'il n'en a pas déjà un).
 */
export function generateCampaignInvite(campaignId, { createCharacter = false, templateId = null } = {}) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  const normalizedTemplateId = templateId ? String(templateId) : null;
  if (normalizedTemplateId) {
    const template = state.templates.find((t) => t.id === normalizedTemplateId);
    if (!template) { const error = new Error('Template introuvable'); error.status = 404; throw error; }
    if (!(campaign.templateIds || []).includes(normalizedTemplateId)) {
      const error = new Error('Le template doit être associé à la campagne pour être proposé à l’invitation');
      error.status = 400;
      throw error;
    }
  }
  campaign.inviteToken = crypto.randomBytes(24).toString('hex');
  campaign.inviteConfig = { createCharacter: Boolean(createCharacter), templateId: normalizedTemplateId };
  scheduleSave();
  return { token: campaign.inviteToken, config: { ...campaign.inviteConfig } };
}

/** Révoque le lien d'invitation courant : l'ancien jeton ne fonctionne plus. */
export function revokeCampaignInvite(campaignId) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  campaign.inviteToken = null;
  campaign.inviteConfig = null;
  scheduleSave();
}

/** Retourne le lien d'invitation courant d'une campagne (pour le MJ), ou null. */
export function getCampaignInvite(campaignId) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  if (!campaign.inviteToken) return null;
  return { token: campaign.inviteToken, config: { ...campaign.inviteConfig } };
}

/**
 * Résout un jeton d'invitation vers les infos publiques de la campagne.
 * Retourne null si le jeton est invalide, révoqué ou régénéré.
 */
export function resolveInviteToken(token) {
  if (!token || typeof token !== 'string' || token.length > 128) return null;
  const campaign = state.campaigns.find((c) => c.inviteToken && c.inviteToken === token);
  if (!campaign) return null;
  const templateId = campaign.inviteConfig?.templateId ?? null;
  const template = templateId ? state.templates.find((t) => t.id === templateId) : null;
  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    createCharacter: Boolean(campaign.inviteConfig?.createCharacter) && Boolean(template),
    templateId: template ? template.id : null,
    templateName: template ? template.name : null,
  };
}

/**
 * Associe un utilisateur à la campagne cible d'une invitation.
 * Retourne les infos de l'invitation + `alreadyMember` (l'utilisateur était-il
 * déjà dans la campagne avant cet appel ? — utilisé pour ne pas recréer un
 * personnage à quelqu'un qui joue déjà).
 */
export function redeemCampaignInvite(token, userId) {
  const invite = resolveInviteToken(token);
  if (!invite) { const error = new Error('Lien d’invitation invalide ou expiré'); error.status = 404; throw error; }
  const user = state.users.find((u) => u.id === userId);
  if (!user) { const error = new Error('Utilisateur introuvable'); error.status = 404; throw error; }
  const campaign = getCampaign(invite.campaignId);
  const alreadyMember = (user.campaignIds || []).includes(campaign.id) || campaign.gmId === user.id;
  if (!alreadyMember) {
    user.campaignIds = [...(user.campaignIds || []), campaign.id];
    scheduleSave();
  }
  return { ...invite, alreadyMember };
}

// ---------------------------------------------------------------------------
// Templates de feuilles de personnage (import JSON)
// ---------------------------------------------------------------------------

export function listTemplates({ includeSchema = false, validOnly = false } = {}) {
  return state.templates.flatMap((template) => {
    let schema = template.schema;
    let valid = true;
    try { schema = validateSheetSchema(schema); } catch { valid = false; }
    if (validOnly && !valid) return [];
    return [{
      ...template,
      schemaId: typeof template.schema?.id === 'string' ? template.schema.id : undefined,
      description: typeof template.schema?.description === 'string' ? template.schema.description : undefined,
      valid,
      schema: includeSchema && valid ? JSON.parse(JSON.stringify(schema)) : undefined,
    }];
  });
}

export function getTemplate(templateId) {
  const template = state.templates.find((entry) => entry.id === templateId);
  if (!template) {
    const error = new Error('Template introuvable');
    error.status = 404;
    throw error;
  }
  return { ...template, schema: validateSheetSchema(template.schema) };
}

/**
 * Accesseur pour l'édition administrateur : retourne le schéma validé si le
 * template est valide, sinon le schéma stocké tel quel avec l'erreur de
 * validation. Un template invalide doit rester éditable pour être corrigé ;
 * la validation stricte s'applique à l'enregistrement (POST/PUT).
 */
export function getTemplateForEdit(templateId) {
  const template = state.templates.find((entry) => entry.id === templateId);
  if (!template) {
    const error = new Error('Template introuvable');
    error.status = 404;
    throw error;
  }
  try {
    return { ...template, schema: validateSheetSchema(template.schema), valid: true };
  } catch (error) {
    return {
      ...template,
      schema: template.schema === undefined ? undefined : JSON.parse(JSON.stringify(template.schema)),
      valid: false,
      validationError: error instanceof Error ? error.message : 'Schéma invalide',
    };
  }
}

/**
 * Accesseur non bloquant pour la migration des fiches : retourne le template
 * avec son schéma validé, ou null s'il est absent du catalogue ou invalide
 * (dans ce cas les fiches conservent leur snapshot).
 */
export function findTemplate(templateId) {
  const template = state.templates.find((entry) => entry.id === templateId);
  if (!template) return null;
  try {
    return { ...template, schema: validateSheetSchema(template.schema) };
  } catch {
    return null;
  }
}

export function getCampaignTemplate(campaignId, templateId) {
  const campaign = getCampaign(campaignId);
  if (!campaign) { const error = new Error('Campagne introuvable'); error.status = 404; throw error; }
  if (!(campaign.templateIds || []).includes(templateId)) {
    const error = new Error('Template non associé à cette campagne');
    error.status = 404;
    throw error;
  }
  return getTemplate(templateId);
}

export function createTemplate({ name, schema }) {
  const normalized = validateSheetSchema(schema);
  const template = {
    id: crypto.randomUUID(),
    name: String(name || normalized.name || 'Template sans nom').trim().slice(0, 80),
    schema: normalized,
    createdAt: new Date().toISOString(),
  };
  state.templates.push(template);
  scheduleSave();
  return { ...template, schema: JSON.parse(JSON.stringify(normalized)) };
}

export function updateTemplate(templateId, { name, schema }) {
  const template = state.templates.find((entry) => entry.id === templateId);
  if (!template) { const error = new Error('Template introuvable'); error.status = 404; throw error; }
  const normalized = validateSheetSchema(schema);
  template.name = String(name || normalized.name || template.name).trim().slice(0, 80);
  template.schema = normalized;
  template.updatedAt = new Date().toISOString();
  scheduleSave();
  // Les systèmes de dés déclarés ont pu changer : resynchronise les campagnes.
  for (const campaign of state.campaigns) {
    if ((campaign.templateIds || []).includes(templateId)) syncCampaignDiceSystems(campaign);
  }
  return { ...template, schema: JSON.parse(JSON.stringify(normalized)) };
}

export function deleteTemplate(templateId) {
  const exists = state.templates.some((t) => t.id === templateId);
  if (!exists) { const error = new Error('Template introuvable'); error.status = 404; throw error; }
  const affected = state.campaigns.filter((campaign) => (campaign.templateIds || []).includes(templateId));
  state.templates = state.templates.filter((t) => t.id !== templateId);
  for (const campaign of state.campaigns) {
    campaign.templateIds = (campaign.templateIds || []).filter((id) => id !== templateId);
  }
  scheduleSave();
  for (const campaign of affected) syncCampaignDiceSystems(campaign);
  return { id: templateId };
}
