import { Router } from 'express';
import { ensureRoom, mutateRoom } from './store.js';
import {
  authenticate, createSession, destroySession, getSessionUser,
  listUsers, createUser, updateUser, deleteUser,
  listCampaigns, createCampaign, updateCampaign, deleteCampaign,
  setCampaignMembers, setCampaignTemplates, setCampaignGm, campaignsForUser, userCanAccessCampaign,
  ensureCampaignForAccess,
  listTemplates, getTemplateForEdit, createTemplate, updateTemplate, deleteTemplate,
  setUserDiceColor,
} from './auth.js';

export const authRouter = Router();
export const adminRouter = Router();

// ---------------------------------------------------------------------------
// Middlewares
// ---------------------------------------------------------------------------

export function extractToken(req) {
  const header = req.get('authorization') || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  // Le query (?token=) sert aux balises <img> des images uploadées, qui ne
  // peuvent pas poser d'en-tête Authorization. Le frontend ne l'utilise que
  // pour ces URL de fichiers ; les appels fetch privilégient l'en-tête.
  return req.get('x-session-token') || req.query.token || '';
}

export function requireAuth(req, res, next) {
  const user = getSessionUser(extractToken(req));
  if (!user) return res.status(401).json({ error: 'Authentification requise' });
  req.user = user;
  req.sessionToken = extractToken(req);
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Réservé à l’administrateur' });
  }
  next();
}

// ---------------------------------------------------------------------------
// Routes d'authentification
// ---------------------------------------------------------------------------

authRouter.post('/login', (req, res) => {
  const user = authenticate(req.body?.login, req.body?.password);
  if (!user) return res.status(401).json({ error: 'Login ou mot de passe incorrect' });
  const session = createSession(user.id);
  res.json({ token: session.token, user, campaigns: campaignsForUser(user) });
});

authRouter.post('/logout', requireAuth, (req, res) => {
  destroySession(req.sessionToken);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user, campaigns: campaignsForUser(req.user) });
});

authRouter.get('/campaigns', requireAuth, (req, res) => {
  res.json(campaignsForUser(req.user));
});

// Repli HTTP quand le WebSocket est coupé : le frontend appelle
// PATCH /api/auth/me/dice-color avec le body { "color": "#rrggbb" }.
authRouter.patch('/me/dice-color', requireAuth, (req, res, next) => {
  try {
    const user = setUserDiceColor(req.user.id, req.body?.color);
    res.json({ user });
  } catch (error) { next(error); }
});

// ---------------------------------------------------------------------------
// Routes d'administration (administrateur uniquement)
// ---------------------------------------------------------------------------

adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/overview', (req, res) => {
  res.json({
    users: listUsers(),
    campaigns: listCampaigns(),
    templates: listTemplates(),
  });
});

// --- Utilisateurs ---

adminRouter.get('/users', (req, res) => res.json(listUsers()));

adminRouter.post('/users', (req, res, next) => {
  try {
    const result = createUser(req.body || {});
    res.status(201).json(result);
  } catch (error) { next(error); }
});

adminRouter.patch('/users/:userId', (req, res, next) => {
  try { res.json(updateUser(req.params.userId, req.body || {})); } catch (error) { next(error); }
});

adminRouter.delete('/users/:userId', (req, res, next) => {
  try { res.json(deleteUser(req.params.userId)); } catch (error) { next(error); }
});

// --- Campagnes ---

adminRouter.get('/campaigns', (req, res) => res.json(listCampaigns()));

adminRouter.post('/campaigns', (req, res, next) => {
  try {
    const campaign = createCampaign(req.body || {});
    ensureRoom(campaign.id, campaign.name); // salle vide initialisée au nom de la campagne
    res.status(201).json(campaign);
  } catch (error) { next(error); }
});

adminRouter.patch('/campaigns/:campaignId', (req, res, next) => {
  try {
    const campaign = updateCampaign(req.params.campaignId, req.body || {});
    if (req.body?.name) mutateRoom(campaign.id, (state) => { state.name = campaign.name; });
    res.json(campaign);
  } catch (error) { next(error); }
});

adminRouter.delete('/campaigns/:campaignId', (req, res, next) => {
  try { res.json(deleteCampaign(req.params.campaignId)); } catch (error) { next(error); }
});

adminRouter.put('/campaigns/:campaignId/members', (req, res, next) => {
  try { res.json(setCampaignMembers(req.params.campaignId, req.body?.userIds)); } catch (error) { next(error); }
});

adminRouter.put('/campaigns/:campaignId/gm', (req, res, next) => {
  try { res.json(setCampaignGm(req.params.campaignId, req.body?.gmId ?? null)); } catch (error) { next(error); }
});

adminRouter.put('/campaigns/:campaignId/templates', (req, res, next) => {
  try { res.json(setCampaignTemplates(req.params.campaignId, req.body?.templateIds)); } catch (error) { next(error); }
});

// --- Templates de feuilles de personnage (import JSON) ---

adminRouter.get('/templates', (req, res) => res.json(listTemplates()));

adminRouter.get('/templates/:templateId', (req, res, next) => {
  try { res.json(getTemplateForEdit(req.params.templateId)); } catch (error) { next(error); }
});

adminRouter.post('/templates', (req, res, next) => {
  try { res.status(201).json(createTemplate(req.body || {})); } catch (error) { next(error); }
});

adminRouter.put('/templates/:templateId', (req, res, next) => {
  try { res.json(updateTemplate(req.params.templateId, req.body || {})); } catch (error) { next(error); }
});

adminRouter.delete('/templates/:templateId', (req, res, next) => {
  try { res.json(deleteTemplate(req.params.templateId)); } catch (error) { next(error); }
});

// ---------------------------------------------------------------------------
// Protection des salles : l'utilisateur doit avoir accès à la campagne.
// Une clé API valide (outils externes) reste acceptée.
// ---------------------------------------------------------------------------

export function requireCampaignAccess(apiKey) {
  return (req, res, next) => {
    if (apiKey && req.get('x-api-key') === apiKey) {
      req.apiKeyAccess = true;
      return next();
    }
    const user = getSessionUser(extractToken(req));
    if (!user) return res.status(401).json({ error: 'Authentification requise' });
    req.user = user;
    // Monté via app.use, req.params n'est pas encore résolu : l'identifiant de
    // salle se lit dans le chemin restant (ex. « /dragon/elements » → « dragon »).
    const campaignId = req.params.roomId || req.path.split('/').filter(Boolean)[0];
    if (!campaignId) return next(); // liste des salles : filtrage effectué par la route
    // Auto-enregistre une campagne accédée directement par URL (salle créée
    // à la volée par ensureRoom) ; l'admin partageant le lien devient membre.
    ensureCampaignForAccess(campaignId, user);
    if (!userCanAccessCampaign(user, campaignId)) {
      return res.status(403).json({ error: 'Vous n’avez pas accès à cette campagne' });
    }
    next();
  };
}

export function userFromToken(token) {
  return getSessionUser(token);
}
