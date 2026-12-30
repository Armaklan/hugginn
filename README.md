# Hugginn

Table de jeu de rôle collaborative en temps réel. Le projet contient un **frontend React/Vite**, un **backend Node/Express**, un canal **WebSocket** et une **API REST** ouverte aux outils externes.

## Fonctionnalités de cette version

- Board de campagne **extensible sans limite fixe** avec carte, grille, zoom, déplacement de la vue et curseurs distants. Les bornes suivent les éléments dans les quatre directions, y compris en coordonnées négatives, sans rétrécir lorsqu’un élément revient dans la zone initiale.
- Éléments partagés : jetons, images, notes, textes, formes et traits dessinés.
- Déplacement et **redimensionnement à huit poignées** des éléments, ou saisie précise de leur position et de leurs dimensions dans la fenêtre d’édition. Ajout d’images par **glisser-déposer** depuis l’ordinateur.
- Post-it éditables par **double-clic**, par leur bouton crayon ou par toute la carte « Sélection ». Texte, couleur et dimensions (`120 × 90` minimum) sont enregistrés après confirmation de l’API ; une erreur laisse la fenêtre ouverte pour réessayer.
- Bibliothèque d’images et import par URL ou par fichier.
- Présence des joueurs, chat, lanceur de dés (`1d20`, `2d6+3`, etc.) et historique des jets.
- Feuilles de personnage avec PV et caractéristiques modifiables.
- Sauvegarde automatique de chaque salle sur le serveur ; l’état survit à un redémarrage.
- API REST documentée pour lire et modifier une salle depuis l’extérieur.

## Démarrage local

Prérequis : Node.js 20.19+ et npm.

```bash
npm install
npm run dev
```

- Frontend : <http://localhost:5173>
- API : <http://localhost:3001/api/health>
- Documentation API : <http://localhost:3001/api/docs>
- Spécification OpenAPI : <http://localhost:3001/api/openapi.json>

Le serveur Vite redirige `/api` et `/ws` vers le backend. Les données locales sont écrites dans `data/<salle>.json` (ce dossier est ignoré par Git).

```bash
npm run build       # vérifie le backend et compile le frontend
npm test            # tests backend, géométrie du board et interactions frontend
```

## Docker Compose

```bash
docker compose up --build
```

- Application : <http://localhost:8080>
- API exposée : <http://localhost:3001>
- Documentation : <http://localhost:3001/api/docs>

Le service `frontend` sert les fichiers compilés avec Nginx et relaie `/api` ainsi que `/ws` vers `backend`. Le service `backend` monte le volume nommé **`hugginn-data`** sur `/data`.

```bash
docker compose ps                 # état des services
docker compose logs -f backend    # journaux API/WebSocket
docker compose down               # arrête sans supprimer les données
docker compose down -v            # attention : supprime aussi le volume de données
```

Les ports sont configurables avec `WEB_PORT` et `API_PORT` (voir `.env.example`).

## API REST externe

La salle de démonstration est `aldor`. Toutes les réponses sont en JSON. Les identifiants de salle acceptent les lettres, chiffres, `_` et `-`.

### Lire une salle

```bash
curl http://localhost:3001/api/rooms/aldor
```

La réponse contient `board`, `elements`, `characters`, `messages`, `rolls` et `revision`. `board.width` et `board.height` décrivent la carte d’origine ; `board.bounds` (`minX`, `minY`, `maxX`, `maxY`) décrit le monde extensible. Après chaque ajout ou `PATCH` d’élément, le serveur agrandit automatiquement ces bornes avec une marge de 80 unités, sans plafond fixe et sans les rétrécir.

### Ajouter un élément

```bash
curl -X POST http://localhost:3001/api/rooms/aldor/elements \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "note",
    "x": 420,
    "y": 300,
    "width": 230,
    "height": 150,
    "rotation": 0,
    "data": { "text": "Une note ajoutée par un outil externe", "color": "#e7c76d" }
  }'
```

Types acceptés par le frontend : `token`, `image`, `note`, `shape`, `text`, `draw`.

### Modifier, déplacer ou supprimer un élément

```bash
curl -X PATCH http://localhost:3001/api/rooms/aldor/elements/ELEMENT_ID \
  -H 'Content-Type: application/json' \
  -d '{ "x": 500, "y": 350, "data": { "label": "Nouveau nom" } }'

curl -X DELETE http://localhost:3001/api/rooms/aldor/elements/ELEMENT_ID
```

### Modifier le board et lancer les dés

```bash
curl -X PUT http://localhost:3001/api/rooms/aldor/board \
  -H 'Content-Type: application/json' \
  -d '{ "gridVisible": false, "gridSize": 50 }'

curl -X POST http://localhost:3001/api/rooms/aldor/rolls \
  -H 'Content-Type: application/json' \
  -d '{ "formula": "2d6+3", "author": "Robot MJ" }'
```

Autres routes : `POST /api/rooms/:roomId/messages`, `PATCH /api/rooms/:roomId/characters/:characterId`, `PUT /api/rooms/:roomId/elements` (remplacement complet), `GET /api/rooms/:roomId/rolls`.

### Protéger l’API

Définir `API_KEY` côté backend active la vérification de l’en-tête `x-api-key` sur `/api` (hors healthcheck) :

```bash
curl http://localhost:3001/api/rooms/aldor -H 'x-api-key: ma-cle-secrete'
```

Pour un déploiement public, placer aussi l’application derrière HTTPS et une authentification des salles. La version actuelle est une base de développement sans comptes ni gestion fine des permissions.

## Temps réel

Le client se connecte à :

```text
/ws?room=aldor&name=Armand&role=Maître%20du%20jeu&avatar=/avatars/lyra.svg
```

Messages client pris en charge : `element:add`, `element:update`, `element:delete`, `elements:replace`, `board:update`, `message:add`, `roll`, `character:update`, `cursor`, `ping`.

Le serveur diffuse l’état complet de la salle après chaque mutation (`type: "state"`) ainsi que les présences et curseurs. Cette approche simple privilégie la cohérence de la démonstration ; une évolution vers des opérations CRDT pourra être ajoutée pour des boards très volumineux.

## Persistance

`backend/src/store.js` conserve les salles en mémoire et programme une écriture JSON atomique (fichier temporaire puis `rename`) après chaque mutation. `DATA_DIR` permet de changer l’emplacement :

```bash
DATA_DIR=/tmp/hugginn-data PORT=3001 node backend/src/index.js
```

Les images importées sont stockées en data URL dans l’élément, ce qui les rend immédiatement portables avec la salle. Pour une production à fort volume, les remplacer par un stockage objet (S3, MinIO…) et ne conserver que leur URL dans le JSON.

## Structure

```text
├── backend/
│   ├── src/index.js       # Express, routes REST et WebSocket
│   ├── src/store.js       # salles et persistance atomique
│   ├── src/geometry.js    # bornes extensibles et limites des éléments
│   ├── src/dice.js        # moteur de jets
│   └── src/seed.js        # campagne de démonstration
├── frontend/
│   ├── src/components/    # board, panneaux, modales et vues
│   ├── src/HugginnApp.tsx # état et synchronisation client
│   ├── src/styles/        # design responsive
│   └── public/            # carte et illustrations locales
├── data/                  # persistance locale (ignorée par Git)
├── docker-compose.yml
└── package.json           # workspaces et commandes communes
```
