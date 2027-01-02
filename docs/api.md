# API Hugginn

L’API REST permet de lire et de modifier une campagne, son tableau blanc, ses personnages, son journal et ses musiques. Le serveur reste l’autorité pour l’authentification, les permissions, la validation et les projections : une interface ne doit jamais être le seul contrôle d’accès.

- **Spécification OpenAPI 3.0.3** : [`/api/openapi.json`](/api/openapi.json).
- **Page de référence historique** : [`/api/docs`](/api/docs).
- **Santé du serveur** : `GET /api/health`.

Les exemples ci-dessous utilisent `<roomId>` pour l’identifiant de la campagne. Les réponses de salle sont des **projections filtrées** adaptées à l’utilisateur et à la scène demandée.

## Authentification et droits

### Session utilisateur

```http
POST /api/auth/login
Content-Type: application/json

{ "login": "alice", "password": "…" }
```

La réponse contient un `token`, l’utilisateur et ses campagnes. Pour les appels suivants :

```http
Authorization: Bearer <token>
```

| Méthode et route | Rôle |
| --- | --- |
| `POST /api/auth/login` | Ouvrir une session. |
| `POST /api/auth/logout` | Fermer la session courante. |
| `GET /api/auth/me` | Lire le profil et les campagnes accessibles. |
| `GET /api/auth/campaigns` | Lister les campagnes de l’utilisateur. |
| `PATCH /api/auth/me/dice-color` | Modifier sa couleur de dés avec `{ "color": "#rrggbb" }`. |

Les routes `/api/rooms/*` exigent une session dont l’utilisateur est membre de la campagne. Les routes `/api/admin/*` exigent en plus le rôle global `admin`. Dans une campagne, les actions de gestion sont réservées au **MJ** ; les joueurs ne peuvent modifier que ce que les routes et les projections leur autorisent.

Pour les balises `<img>` et les fichiers audio, le jeton peut être transmis avec `?token=`. Le frontend privilégie l’en-tête `Authorization` pour les appels `fetch` et n’ajoute le jeton de query qu’aux URL de fichiers `/api/`.

### Clé API externe

Si le serveur configure `API_KEY`, un outil externe peut envoyer `x-api-key: <clé>`. Cette clé ne donne pas accès à l’administration ni aux scènes privées : elle est limitée aux accès publics explicitement prévus. Ne jamais la mettre dans une variable `VITE_*` ni dans le code client.

### Invitations

| Méthode et route | Accès |
| --- | --- |
| `GET /api/invite/<token>` | Informations publiques de l’invitation. |
| `POST /api/invite/<token>/register` | Créer un compte et rejoindre la campagne. |
| `POST /api/invite/<token>/login` | Se connecter via l’invitation. |
| `POST /api/invite/<token>/redeem` | Rejoindre la campagne avec une session existante. |
| `GET /api/rooms/<roomId>/invite` | Lire le lien courant (MJ). |
| `POST /api/rooms/<roomId>/invite` | Générer ou régénérer le lien (MJ). |
| `DELETE /api/rooms/<roomId>/invite` | Révoquer le lien (MJ). |

## Campagnes et scènes

| Méthode et route | Description |
| --- | --- |
| `GET /api/rooms` | Lister les campagnes accessibles, avec leurs projections. |
| `GET /api/rooms/<roomId>` | Lire la campagne et le board de la scène courante. |
| `GET /api/rooms/<roomId>?scene=<sceneId>` | Lire une autre scène accessible. |
| `GET /api/rooms/<roomId>/scenes` | Lister les scènes visibles et la scène active. |
| `POST /api/rooms/<roomId>/scenes` | Créer une scène (MJ) : `name`, `chapter`, `visibility`, `backgroundColor`. |
| `PATCH /api/rooms/<roomId>/scenes/<sceneId>` | Modifier une scène (MJ). |
| `POST /api/rooms/<roomId>/scenes/<sceneId>/activate` | Activer une scène publique pour toute la campagne (MJ). |
| `DELETE /api/rooms/<roomId>/scenes/<sceneId>` | Supprimer une scène et son board (MJ, dernière scène refusée). |

Une scène privée n’est projetée que pour le MJ qui la possède. `sceneId` désigne la scène consultée par le client ; `activeSceneId` désigne la scène diffusée à toute la campagne.

## Tableau blanc et éléments

| Méthode et route | Description |
| --- | --- |
| `PUT /api/rooms/<roomId>/board` | Modifier la grille et les dimensions du board de la scène. |
| `POST /api/rooms/<roomId>/elements` | Ajouter un élément (`image`, `token`, `note`, forme, carte, lien…). |
| `PATCH /api/rooms/<roomId>/elements/<elementId>` | Modifier un élément. |
| `DELETE /api/rooms/<roomId>/elements/<elementId>` | Supprimer un élément et ses liens attachés. |
| `PUT /api/rooms/<roomId>/elements` | Remplacer les éléments de la scène. |

Les routes acceptent le paramètre `?scene=<sceneId>` lorsqu’elles portent sur une scène précise. Un lien est un élément de type `link` dont `data.from` et `data.to` référencent deux éléments existants ; sa géométrie est recalculée à partir de leurs positions.

### Images uploadées

| Méthode et route | Description |
| --- | --- |
| `POST /api/rooms/<roomId>/uploads` | Enregistrer `{ name, dataUrl }` (image PNG, JPEG, WebP, GIF ou SVG, 10 Mo maximum). |
| `GET /api/rooms/<roomId>/uploads/<fileName>` | Servir le fichier image. |

L’upload retourne une URL de la forme `/api/rooms/<roomId>/uploads/<fichier>`. Les images sont stockées sur disque, pas en data URL dans le JSON de la salle.

## Chat et dés

| Méthode et route | Description |
| --- | --- |
| `POST /api/rooms/<roomId>/messages` | Publier un message de chat. |
| `GET /api/rooms/<roomId>/rolls` | Lire l’historique des jets. |
| `POST /api/rooms/<roomId>/rolls` | Lancer `{ "formula": "2d6+3" }`. |
| `PUT /api/rooms/<roomId>/dice-systems` | Remplacer les systèmes manuels avec `{ "systems": [...] }` (MJ). |

Les formules acceptent notamment les dés explosifs (`1d6e`, `1d6E`), la conservation (`3d10g1`, `3d10l2`), le comptage (`3d10>7`) et les couleurs `#rrggbb`. Les jetons déclaratifs comme `dQin+2` sont documentés dans le [guide des systèmes de dés](./dice-systems.md).

## Personnages et dossiers

| Méthode et route | Description |
| --- | --- |
| `GET /api/rooms/<roomId>/character-templates` | Lister les templates associés à la campagne. |
| `POST /api/rooms/<roomId>/characters` | Créer un personnage depuis un template associé. |
| `PATCH /api/rooms/<roomId>/characters/<characterId>` | Modifier les valeurs, états, avatar ou statut (propriétaire ou MJ). |
| `PATCH /api/rooms/<roomId>/characters/<characterId>/owner` | Associer ou dissocier le propriétaire (MJ). |
| `DELETE /api/rooms/<roomId>/characters/<characterId>` | Supprimer un personnage (MJ). |
| `POST /api/rooms/<roomId>/character-folders` | Créer un dossier de personnages (MJ). |
| `PATCH /api/rooms/<roomId>/character-folders/<folderId>` | Renommer un dossier (MJ). |
| `DELETE /api/rooms/<roomId>/character-folders/<folderId>` | Supprimer un dossier sans supprimer ses personnages (MJ). |
| `PATCH /api/rooms/<roomId>/characters/<characterId>/folder` | Affecter `{ "folderId": "…" }` ou retirer avec `null` (MJ). |

Le format des templates et des valeurs est décrit dans le [guide des feuilles de personnage](./character-sheets.md). Les champs `gmOnly` sont retirés des projections joueur.

## Journal collaboratif

| Méthode et route | Description |
| --- | --- |
| `POST /api/rooms/<roomId>/notes` | Créer une note. |
| `PATCH /api/rooms/<roomId>/notes/<noteId>` | Modifier le titre, le contenu ou la visibilité. |
| `DELETE /api/rooms/<roomId>/notes/<noteId>` | Supprimer une note. |
| `POST /api/rooms/<roomId>/notes/import` | Importer `{ name, content }` en Markdown, ou `{ name, dataUrl }` pour un ZIP (MJ). |
| `POST /api/rooms/<roomId>/journal-folders` | Créer un dossier de journal (MJ). |
| `PATCH /api/rooms/<roomId>/journal-folders/<folderId>` | Renommer un dossier (MJ). |
| `DELETE /api/rooms/<roomId>/journal-folders/<folderId>` | Supprimer un dossier sans supprimer ses notes (MJ). |
| `PATCH /api/rooms/<roomId>/notes/<noteId>/folder` | Ranger une note avec `folderId`, ou `null` (MJ). |

Un import Markdown crée un journal public. Un ZIP crée un dossier et un journal par fichier Markdown ; les images incluses sont uploadées et leurs références réécrites. Les notes privées utilisent `visibility: "private"` et `allowedUserIds`, modifiables par le MJ uniquement. Une note inaccessible renvoie `404` afin de ne pas révéler son existence.

Le contenu collaboratif temps réel utilise le canal WebSocket **`/yjs/<noteId>`**, authentifié et vérifié contre la campagne et la visibilité de la note. L’état binaire Yjs n’est pas exposé dans les projections REST.

## Musiques et thème

| Méthode et route | Description |
| --- | --- |
| `GET /api/rooms/<roomId>/music` | Lister les métadonnées des pistes et la lecture courante. |
| `POST /api/rooms/<roomId>/music` | Ajouter `{ name, dataUrl }` (MJ, audio de 10 Mo maximum). |
| `PATCH /api/rooms/<roomId>/music/<trackId>` | Renommer une piste (MJ). |
| `DELETE /api/rooms/<roomId>/music/<trackId>` | Supprimer une piste (MJ). |
| `GET /api/rooms/<roomId>/music/<trackId>/audio` | Streamer le contenu audio. |
| `PUT /api/rooms/<roomId>/music/playback` | Diffuser ou arrêter `{ trackId, playing }` (MJ). |
| `POST /api/rooms/<roomId>/music-folders` | Créer un dossier de musiques (MJ). |
| `PATCH /api/rooms/<roomId>/music-folders/<folderId>` | Renommer un dossier (MJ). |
| `DELETE /api/rooms/<roomId>/music-folders/<folderId>` | Supprimer un dossier sans supprimer ses pistes (MJ). |
| `PATCH /api/rooms/<roomId>/music/<trackId>/folder` | Ranger une piste avec `folderId`, ou `null` (MJ). |
| `PUT /api/rooms/<roomId>/theme` | Appliquer le thème de la campagne (MJ). |

La data URL audio n’apparaît pas dans les projections de salle ; elle est servie uniquement par la route audio. Le volume reste un réglage local à chaque utilisateur.

## Administration globale

Les routes suivantes sont réservées au rôle global `admin` :

| Méthode et route | Description |
| --- | --- |
| `GET /api/admin/overview` | Vue d’ensemble des utilisateurs, campagnes et templates. |
| `GET /api/admin/users` | Lister les utilisateurs. |
| `POST /api/admin/users` | Créer un utilisateur. |
| `PATCH /api/admin/users/<userId>` | Modifier un utilisateur. |
| `DELETE /api/admin/users/<userId>` | Supprimer un utilisateur. |
| `GET /api/admin/campaigns` | Lister les campagnes. |
| `POST /api/admin/campaigns` | Créer une campagne. |
| `PATCH /api/admin/campaigns/<campaignId>` | Modifier une campagne. |
| `DELETE /api/admin/campaigns/<campaignId>` | Supprimer une campagne. |
| `PUT /api/admin/campaigns/<campaignId>/members` | Remplacer les membres avec `{ "userIds": [...] }`. |
| `PUT /api/admin/campaigns/<campaignId>/gm` | Assigner le MJ avec `{ "gmId": "…" }` ou `null`. |
| `PUT /api/admin/campaigns/<campaignId>/templates` | Associer des templates avec `{ "templateIds": [...] }`. |
| `GET /api/admin/templates` | Lister les templates. |
| `GET /api/admin/templates/<templateId>` | Lire un template pour édition. |
| `POST /api/admin/templates` | Importer un template de fiche. |
| `PUT /api/admin/templates/<templateId>` | Mettre à jour un template. |
| `DELETE /api/admin/templates/<templateId>` | Supprimer un template. |

Les routes de campagne permettent aussi au MJ de gérer les membres et templates avec `GET`/`PUT /api/rooms/<roomId>/members`, `GET /api/rooms/<roomId>/available-users`, `GET /api/rooms/<roomId>/available-templates` et `PUT /api/rooms/<roomId>/templates`.

## Temps réel

- **`/ws`** : état de la campagne, présences, curseurs, chat, jets et mutations du board. Les messages utilisent des projections filtrées et des révisions ; les patchs optimistes portent un `seq` acquitté par `ack`.
- **`/yjs/<noteId>`** : synchronisation collaborative du journal avec Yjs.

Les clients ignorent les états plus anciens que leur révision courante. Toute évolution du protocole doit rester synchronisée entre le backend, le frontend, les types, les tests et cette documentation.

## Guides liés

- [Feuilles de personnage](./character-sheets.md)
- [Macros JavaScript](./macros.md)
- [Systèmes de dés](./dice-systems.md)
