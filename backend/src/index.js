import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import { getRoom, addElement, updateElement, deleteElement, updateBoard, replaceElements, addMessage, addRoll, updateCharacter, flush, DATA_DIR } from './store.js';
import { rollDice } from './dice.js';
import { DEFAULT_ROOM_ID } from './seed.js';

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const port = Number(process.env.PORT || 3001);
const apiKey = process.env.API_KEY || '';
const roomClients = new Map();
const colors = ['#d7b46a', '#7f9fb2', '#9b87b8', '#7dbb9b', '#d47b6d', '#c58ab5'];

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use('/api', (req, res, next) => {
  if (apiKey && req.path !== '/health' && req.get('x-api-key') !== apiKey) {
    return res.status(401).json({ error: 'Clé API manquante ou invalide' });
  }
  next();
});

const roomId = (req) => req.params.roomId || DEFAULT_ROOM_ID;
const cleanText = (value, max = 2000) => String(value || '').trim().slice(0, max);

function presenceFor(room) {
  return [...(roomClients.get(room)?.values() || [])].map(({ id, name, role, avatar, color, cursor }) => ({ id, name, role, avatar, color, cursor }));
}

function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function broadcast(room, message, except) {
  for (const client of roomClients.get(room)?.keys() || []) {
    if (client !== except) send(client, message);
  }
}

function broadcastState(room) {
  broadcast(room, { type: 'state', state: getRoom(room) });
}

function broadcastPresence(room) {
  broadcast(room, { type: 'presence', presence: presenceFor(room) });
}

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'hugginn-api', storage: DATA_DIR, time: new Date().toISOString() }));
app.get('/api/rooms', (req, res) => res.json([getRoom(DEFAULT_ROOM_ID)]));
app.get('/api/rooms/:roomId', (req, res, next) => {
  try { res.json(getRoom(roomId(req))); } catch (error) { next(error); }
});
app.put('/api/rooms/:roomId/board', (req, res, next) => {
  try { updateBoard(roomId(req), req.body || {}); broadcastState(roomId(req)); res.json(getRoom(roomId(req))); } catch (error) { next(error); }
});
app.post('/api/rooms/:roomId/elements', (req, res, next) => {
  try { const element = addElement(roomId(req), req.body || {}); broadcastState(roomId(req)); res.status(201).json(element); } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/elements/:elementId', (req, res, next) => {
  try { const element = updateElement(roomId(req), req.params.elementId, req.body || {}); broadcastState(roomId(req)); res.json(element); } catch (error) { next(error); }
});
app.delete('/api/rooms/:roomId/elements/:elementId', (req, res, next) => {
  try { const result = deleteElement(roomId(req), req.params.elementId); broadcastState(roomId(req)); res.json(result); } catch (error) { next(error); }
});
app.put('/api/rooms/:roomId/elements', (req, res, next) => {
  try { replaceElements(roomId(req), req.body?.elements); broadcastState(roomId(req)); res.json(getRoom(roomId(req))); } catch (error) { next(error); }
});
app.post('/api/rooms/:roomId/messages', (req, res, next) => {
  try {
    const text = cleanText(req.body?.text);
    if (!text) return res.status(400).json({ error: 'Le message ne peut pas être vide' });
    const user = req.body || {};
    const message = addMessage(roomId(req), { author: cleanText(user.author, 60) || 'Aventurier', avatar: cleanText(user.avatar, 500), color: cleanText(user.color, 30), text });
    broadcastState(roomId(req)); res.status(201).json(message);
  } catch (error) { next(error); }
});
app.post('/api/rooms/:roomId/rolls', (req, res, next) => {
  try {
    const result = rollDice(req.body?.formula);
    const user = req.body || {};
    const roll = addRoll(roomId(req), { ...result, author: cleanText(user.author, 60) || 'Aventurier', avatar: cleanText(user.avatar, 500), color: cleanText(user.color, 30) });
    broadcastState(roomId(req)); res.status(201).json(roll);
  } catch (error) { next(error); }
});
app.get('/api/rooms/:roomId/rolls', (req, res, next) => {
  try { res.json(getRoom(roomId(req)).rolls); } catch (error) { next(error); }
});
app.patch('/api/rooms/:roomId/characters/:characterId', (req, res, next) => {
  try { const character = updateCharacter(roomId(req), req.params.characterId, req.body || {}); broadcastState(roomId(req)); res.json(character); } catch (error) { next(error); }
});
app.get('/api/openapi.json', (req, res) => res.json({
  openapi: '3.0.3',
  info: { title: 'Hugginn API', version: '0.1.0', description: 'API publique pour interagir avec les tables Hugginn.' },
  servers: [{ url: '/' }],
  paths: {
    '/api/rooms/{roomId}': { get: { summary: 'Lire une salle et son board', responses: { 200: { description: 'État complet de la salle' } } } },
    '/api/rooms/{roomId}/elements': { post: { summary: 'Ajouter un élément', responses: { 201: { description: 'Élément créé' } } }, put: { summary: 'Remplacer tous les éléments', responses: { 200: { description: 'Salle mise à jour' } } } },
    '/api/rooms/{roomId}/elements/{elementId}': { patch: { summary: 'Modifier la position ou les dimensions d’un élément et étendre le board', responses: { 200: { description: 'Élément modifié' } } }, delete: { summary: 'Supprimer un élément', responses: { 200: { description: 'Élément supprimé' } } } },
    '/api/rooms/{roomId}/board': { put: { summary: 'Modifier les paramètres du board', responses: { 200: { description: 'Salle mise à jour' } } } },
    '/api/rooms/{roomId}/rolls': { get: { summary: 'Historique des jets', responses: { 200: { description: 'Liste des jets' } } }, post: { summary: 'Lancer les dés', responses: { 201: { description: 'Résultat du jet' } } } },
    '/api/rooms/{roomId}/messages': { post: { summary: 'Publier un message de chat', responses: { 201: { description: 'Message créé' } } } },
    '/api/rooms/{roomId}/characters/{characterId}': { patch: { summary: 'Modifier une feuille de personnage', responses: { 200: { description: 'Personnage modifié' } } } },
  },
}));
app.get('/api/docs', (req, res) => res.type('html').send(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>API Hugginn</title><style>body{background:#11131a;color:#eee;font:15px system-ui;max-width:900px;margin:50px auto;padding:0 24px;line-height:1.6}code,pre{background:#222633;color:#d7b46a;padding:3px 7px;border-radius:5px}pre{padding:18px;overflow:auto}a{color:#b99cff}</style></head><body><h1>Hugginn API</h1><p>API REST pour lire et modifier une table. La salle de démonstration est <code>aldor</code>.</p><h2>Exemples</h2><pre>GET    /api/rooms/aldor\nPOST   /api/rooms/aldor/elements\nPATCH  /api/rooms/aldor/elements/{id}\nDELETE /api/rooms/aldor/elements/{id}\nPUT    /api/rooms/aldor/board\nPOST   /api/rooms/aldor/rolls\nPOST   /api/rooms/aldor/messages\nPATCH  /api/rooms/aldor/characters/{id}</pre><p>Spécification OpenAPI : <a href="/api/openapi.json">/api/openapi.json</a></p><p>Si <code>API_KEY</code> est configuré côté serveur, envoyez-la dans l’en-tête <code>x-api-key</code>.</p></body></html>`));

app.use((error, req, res, next) => {
  console.error(error);
  res.status(error.status || 500).json({ error: error.message || 'Erreur interne du serveur' });
});

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
});

wss.on('connection', (ws, request) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const room = url.searchParams.get('room') || DEFAULT_ROOM_ID;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(room)) { ws.close(1008, 'Salle invalide'); return; }
  const id = crypto.randomUUID();
  const user = {
    id,
    name: cleanText(url.searchParams.get('name'), 60) || 'Aventurier',
    role: cleanText(url.searchParams.get('role'), 40) || 'Joueur',
    avatar: cleanText(url.searchParams.get('avatar'), 500) || '/avatars/lyra.svg',
    color: colors[Math.floor(Math.random() * colors.length)],
    cursor: null,
  };
  ws.room = room;
  if (!roomClients.has(room)) roomClients.set(room, new Map());
  roomClients.get(room).set(ws, user);
  send(ws, { type: 'init', state: getRoom(room), self: user, presence: presenceFor(room) });
  broadcastPresence(room);

  ws.on('message', (raw) => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', error: 'Message JSON invalide' }); }
    try {
      switch (message.type) {
        case 'ping': send(ws, { type: 'pong', time: Date.now() }); break;
        case 'cursor': {
          const current = roomClients.get(room).get(ws);
          current.cursor = message.cursor && { x: Number(message.cursor.x), y: Number(message.cursor.y) };
          broadcast(room, { type: 'cursor', id, cursor: current.cursor }, ws);
          break;
        }
        case 'element:add': addElement(room, message.element || {}); broadcastState(room); break;
        case 'element:update': updateElement(room, message.id, message.patch || {}); broadcastState(room); break;
        case 'element:delete': deleteElement(room, message.id); broadcastState(room); break;
        case 'board:update': updateBoard(room, message.patch || {}); broadcastState(room); break;
        case 'elements:replace': replaceElements(room, message.elements); broadcastState(room); break;
        case 'message:add': {
          const text = cleanText(message.text);
          if (!text) break;
          const author = roomClients.get(room).get(ws);
          addMessage(room, { author: author.name, avatar: author.avatar, color: author.color, text });
          broadcastState(room); break;
        }
        case 'roll': {
          const author = roomClients.get(room).get(ws);
          const result = rollDice(message.formula);
          addRoll(room, { ...result, author: author.name, avatar: author.avatar, color: author.color });
          broadcastState(room); break;
        }
        case 'character:update': updateCharacter(room, message.id, message.patch || {}); broadcastState(room); break;
        default: send(ws, { type: 'error', error: 'Type de message inconnu' });
      }
    } catch (error) { send(ws, { type: 'error', error: error.message }); }
  });

  ws.on('close', () => {
    const clients = roomClients.get(room);
    clients?.delete(ws);
    if (clients?.size === 0) roomClients.delete(room);
    broadcastPresence(room);
  });
});

server.listen(port, '0.0.0.0', () => console.log(`Hugginn API prête sur http://0.0.0.0:${port} — stockage: ${DATA_DIR}`));

function shutdown() { flush(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
