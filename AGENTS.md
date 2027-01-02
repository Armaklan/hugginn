# AGENTS.md — Hugginn

Instructions de contexte pour les agents qui interviennent sur ce dépôt. Lire ce fichier avec `README.md` avant toute modification significative.

## 1. Produit et stack

Hugginn est une table de jeu de rôle collaborative en temps réel, en français, avec :

- un frontend **React 19 + TypeScript strict + Vite** ;
- un backend **Node.js + Express**, en JavaScript ES modules ;
- une API REST, un canal **WebSocket `/ws`** et un canal collaboratif **Yjs `/yjs/<noteId>`** ;
- une persistance locale en fichiers JSON, sans base de données ;
- Docker Compose pour le déploiement (frontend Nginx + backend Node).

Fonctionnalités centrales : comptes et campagnes, administration, scènes publiques/privées, tableau blanc extensible, éléments partagés, chat, dés 3D, feuilles de personnage dynamiques et journal collaboratif Crepe/Milkdown/Yjs.

Prérequis : **Node.js >= 20.19** et npm. Les dépendances sont gérées par les workspaces npm `backend` et `frontend` déclarés dans `package.json`.

## 2. Commandes à connaître

À exécuter depuis la racine :

```bash
npm install                 # installer les dépendances
npm run dev                 # backend :3001 + frontend :5173
npm run build               # vérifications backend + build frontend
npm test                    # tous les tests backend puis frontend
npm start                   # servir le backend
```

Commandes ciblées :

```bash
npm run build --workspace=backend
npm run build --workspace=frontend
npm test --workspace=backend
npm test --workspace=frontend
node --test backend/src/dice.test.js       # exemple de test backend ciblé
node --test frontend/src/presence.test.mjs # exemple de test frontend ciblé
```

Docker :

```bash
docker compose up --build
docker compose ps
docker compose logs -f backend
docker compose down          # conserve le volume de données
```

Ne pas utiliser `docker compose down -v` sans demande explicite : cela supprime le volume `hugginn-data`.

Il n’y a pas de script lint/format dédié. Le build backend effectue des `node --check` ; le build frontend exécute `tsc -b` puis `vite build`.

## 3. Carte du code

```text
backend/src/
├── index.js          # serveur HTTP, routes REST, WebSocket /ws et upgrade /yjs
├── auth.js           # comptes, sessions scrypt, campagnes et templates
├── authRoutes.js     # routes /api/auth et /api/admin, middlewares d’accès
├── store.js          # état en mémoire, mutations et persistance JSON atomique
├── uploads.js        # images du board sur disque, service et migration des data URL
├── roomModel.js      # normalisation, migrations et projections filtrées
├── journalCollab.js  # documents Yjs et synchronisation du journal
├── journalImport.js  # import Markdown/ZIP, images et réécriture des références
├── geometry.js       # bornes du monde et géométrie des éléments
├── dice.js           # validation et exécution des jets de dés
└── seed.js           # campagne de démonstration et salles vides

frontend/src/
├── App.tsx           # authentification et aiguillage des routes
├── router.ts         # routage History API, sans React Router
├── auth.tsx          # contexte de session
├── api.ts            # client REST et construction des URL WebSocket
├── HugginnApp.tsx    # état de la campagne et synchronisation temps réel
├── search.ts         # recherche pure, scènes, journal et commandes /msg /roll
├── panelShortcuts.ts # mapping F1–F8 et métadonnées des panels
├── types.ts          # contrats TypeScript échangés avec l’API
├── pages/            # connexion, campagnes, admin et vues détachées
├── components/       # board, panneaux, fiches, journal et modales
├── *.ts              # logique pure extraite et testable (scènes, présence, géométrie, dossiers…)
└── styles/           # CSS par domaine, importé via styles.css

shared/
├── characterSheet.js # validation, valeurs, projections et résumés des fiches
├── characterSheet.d.ts
├── formula.js        # parseur/évaluateur arithmétique sans eval
├── linkGeometry.js   # géométrie pure des liens du board (ancres, courbes, flèches, bornes)
└── linkGeometry.d.ts
```

`shared/` n’est pas un workspace npm : il est importé par chemins relatifs. Toute évolution d’une fiche partagée doit rester compatible avec le backend, le frontend, les déclarations `.d.ts` et les anciennes données.

Références fonctionnelles :

- `README.md` : comportement attendu, installation, API, WebSocket et persistance ;
- `docs/character-sheets.md` : format `hugginn.character-sheet` v1 ;
- `examples/fabula-ultima.json` : exemple de template importable ;
- `frontend/src/types.ts` : formes de données côté client ;
- routes OpenAPI et page de documentation : `backend/src/index.js` (`/api/openapi.json`, `/api/docs`).

## 4. Invariants métier et de sécurité

Ces règles priment sur une simplification côté interface.

### Authentification et autorisations

- Le **serveur est l’autorité** pour l’authentification, les permissions, la validation et les projections. Ne jamais se contenter de masquer un contrôle dans React.
- `/api/admin/*` exige le rôle `admin`. Les routes `/api/rooms/*`, `/ws` et `/yjs` exigent une session autorisée pour la campagne, sauf accès externe explicitement prévu par `API_KEY`.
- Sur les routes de salle et `/ws`, une clé API externe ne donne accès qu’aux **scènes publiques**, jamais à l’administration ni aux scènes privées. `/yjs` vérifie aussi que la note appartient à la campagne.
- Une scène privée n’est visible que par l’administrateur qui la possède. Ne pas révéler son existence dans les réponses ou événements destinés aux autres utilisateurs.
- Les champs `gmOnly` des feuilles sont retirés par le serveur des projections joueur. Seuls le propriétaire (`ownerId`) ou un administrateur peuvent modifier une fiche.
- Ne jamais committer `.env`, `data/auth.json`, les autres fichiers `data/*.json`, des sessions, mots de passe ou clés. `API_KEY` et `ADMIN_PASSWORD` ne doivent jamais être exposés dans une variable `VITE_*`.

### Campagnes, scènes et temps réel

- Chaque scène possède son propre `board` et ses propres `elements`. Personnages, messages, jets et notes sont partagés par toute la campagne.
- Distinguer `sceneId` (scène consultée individuellement) et `activeSceneId` (scène diffusée à toute la campagne). Une scène privée ne peut pas être la scène active.
- Préserver les migrations des anciennes salles et la compatibilité des fiches historiques à `stats` numériques dans `roomModel.js` et `store.js`.
- Les événements et réponses temps réel doivent utiliser des **projections filtrées**, pas exposer l’état complet de toutes les scènes.
- Les présences techniques sont par connexion, mais le frontend dédoublonne les joueurs par `userId`. Curseurs et présences sont isolés par scène.
- Les clients ignorent les états dont la `revision` est plus ancienne. Toute modification du protocole doit synchroniser backend, frontend, types, tests et documentation.
- Le rail utilise `openPanels` pour conserver plusieurs panneaux ouverts ; ne pas revenir à un état à onglet unique. Leurs layouts restent indépendants dans `panelLayout.ts` et les raccourcis F1–F8 sont centralisés dans `panelShortcuts.ts`.
- Le panel **Macro** (F8) est réservé au rôle `admin` : raccourci marqué `adminOnly` dans `panelShortcuts.ts`, filtré dans le rail et la recherche via `visiblePanelShortcuts`, bloqué dans `handlePanel` (`isPanelAllowed`) et revérifié dans `runMacro`. Les macros sont stockées en localStorage par utilisateur (`macroStorage.ts`, exemples semés au premier lancement) ; leur code est le corps d'une fonction async recevant `api` (`macroRuntime.ts`, modales de saisie via `MacroPromptModal.tsx`, API documentée dans `docs/macros.md`). Leurs modifications de fiches passent par `saveCharacter`, donc par les routes validées par le serveur : ne jamais contourner cette chaîne.
- La palette utilise `search.ts` pour les panels, personnages, éléments, scènes, notes et musiques. Sélectionner un élément envoie un `centerRequest` au `Board`, qui utilise `centerCameraOnElement` sans changer le zoom. Une musique propose « Ouvrir le panel Musique » à tous et « Diffuser / Arrêter la diffusion » au seul admin (actions `play`/`stop` réutilisant `playMusic`/`stopMusic`, comme les scènes réutilisent `joinScene`/`handleActivateScene`).
- Dans la palette, les flèches haut/bas parcourent les propositions activées avec bouclage, Entrée valide la proposition active et le focus reste dans le champ de recherche pendant la navigation et la saisie.
- `/msg` et `/roll` doivent réutiliser `sendChat` et `roll` afin de conserver les mêmes permissions, replis HTTP, notifications et animation 3D que les panneaux.
- Les musiques (`musicTracks` / `musicPlayback`) sont des données de **campagne**, pas de scène. Seul le rôle `admin` peut ajouter, renommer, supprimer une piste ou piloter la lecture (`music:playback`), côté routes REST **et** messages WebSocket. La data URL audio (10 Mo max, stockée dans le JSON de la salle) ne doit **jamais** apparaître dans les projections de salle : elle est servie uniquement par `GET /api/rooms/:roomId/music/:trackId/audio`. Le volume est un réglage local par utilisateur (`musicUtils.ts`, localStorage), jamais synchronisé. Le lecteur audio unique vit dans `HugginnApp.tsx` et suit `musicPlayback` sans rejouer à chaque diffusion d'état.
- Les **dossiers** rangent les personnages (`characterFolders`), les musiques (`musicFolders`) et les blocs-notes du journal (`journalFolders`) de la campagne : `{ id, name, itemIds }`, données partagées projetées à tous, gérées par le **seul MJ** (fonctions `createFolder`/`renameFolder`/`deleteFolder`/`assignFolder` dans `store.js` avec vérification `isGm`, routes REST `/character-folders`, `/music-folders`, `/journal-folders`, `characters/:id/folder`, `music/:id/folder`, `notes/:id/folder`). Un élément n'appartient qu'à **un dossier au maximum** (déplacement = retrait partout puis ajout à la cible, `assignFolder` ; ré-affecter au dossier courant est un no-op) ; `normalizeFolders` (roomModel.js) migre et nettoie (orphelins, doublons). Supprimer un personnage, une piste ou une note le retire de ses dossiers (cascades dans `deleteCharacter`/`deleteMusicTrack`/`deleteNote`) ; supprimer un dossier rend ses éléments « sans dossier » sans les supprimer. Spécificités du journal : les notes `kind: 'card'` ne sont **pas rangeables** (400 à l'affectation, exclues de la normalisation) et la projection filtre `journalFolders` comme les notes — un dossier dont tous les éléments sont invisibles pour le lecteur n'est **pas projeté** (ne pas révéler l'existence de journals privés). L'**état plié/déplié n'est jamais stocké côté serveur** : réglage local par utilisateur, campagne et collection (`frontend/src/folders.ts` + `useCollapsedFolders.ts`, localStorage `hugginn:folders-collapsed:<room>:<kind>` avec kind = characters | music | journal), comme le volume. L'UI est factorisée dans `FolderSection.tsx` / `FolderAssignMenu.tsx`, logique pure dans `folders.ts` (`groupByFolders`, `applyAssignment`). **Drag'n'drop de rangement (MJ)** : HTML5 natif, MIME dédié par collection (`dragMimeForKind`) pour qu'un élément ne se dépose pas dans le dossier d'une autre collection ; les lignes ne sont `draggable` que pour le MJ. **Piège de synchronisation** : le serveur diffuse l'état WebSocket *avant* de répondre aux requêtes REST — toute mise à jour locale consécutive à une réponse REST doit être **idempotente** (`appendFolderIfMissing` pour les créations, cf. `uploadMusic`), sinon l'élément apparaît en double jusqu'à la prochaine resynchronisation.
- Ne pas réintroduire de mentions décoratives de connexion ou de synchronisation dans l’interface ; conserver uniquement les informations utiles à l’action, les erreurs et les chargements.

### Board et persistance

- Le board est extensible dans les quatre directions, y compris en coordonnées négatives. Ses bornes ne rétrécissent pas lorsqu’un élément est déplacé ou supprimé ; la marge standard est de **80 unités**.
- Un glisser ou redimensionnement n’est **synchronisé qu’au relâchement** : pendant le geste, le `Board` n’applique que des patchs locaux (`sync=false`). Ne pas réintroduire de synchronisation périodique pendant le geste.
- **Patchs optimistes acquittés (seq/ack)** : chaque `element:update` / `elements:patch` envoyé porte un `seq` ; le serveur conserve `ws.lastSeq` par connexion (avancé uniquement après succès) et diffuse `ack` dans chaque message `state`. Le client garde ses patchs dans `pendingPatchesRef` (helpers de `roomPatches.ts` : `seq = 0` = geste en cours) et les **réapplique sur les états entrants tant qu’ils ne sont pas acquittés** — l’écho de ses propres envois ne fait jamais « reculer » un élément, y compris quand on enchaîne les mouvements plus vite que la latence, tandis que les changements des autres joueurs sont toujours acceptés. Une erreur serveur porte le `seq` fautif : le client abandonne ces patchs (`dropPendingSeq`) et se resynchronise par HTTP. `init` (connexion neuve) purge tout le pending. Ne pas ignorer aveuglément les diffusions auto-déclenchées : elles transportent aussi les changements des autres joueurs.
- Les images du board (éléments `image`/`token`, fond de carte) sont **stockées sur disque** dans `DATA_DIR/uploads/<salle>/` et référencées par l’URL standard `/api/rooms/<salle>/uploads/<fichier>` — jamais en data URL dans le JSON ni dans les diffusions. `backend/src/uploads.js` gère l’upload (`POST /api/rooms/:roomId/uploads`), le service (`GET .../uploads/:fichier`, jeton `?token=` accepté car une balise `<img>` ne pose pas d’en-tête, CSP sans script pour les SVG) et la **migration automatique** des data URL restantes, au chargement de la salle comme à chaque `mutateRoom`. Le frontend affiche ces URL via `authenticatedFileUrl` (`api.ts`), qui n’ajoute le jeton qu’aux chemins `/api/`.
- `board.width` et `board.height` décrivent la carte d’origine, pas une limite du monde. La géométrie existe côté backend (`backend/src/geometry.js`) et frontend (`frontend/src/boardGeometry.ts`) : garder les deux implémentations cohérentes et testées.
- Les liens (`type: 'link'`) sont des éléments comme les autres, reliés par `data.from`/`data.to` (ids d’éléments existants de la scène, jamais des liens). Leur géométrie (ancres, courbe, flèches, bornes) est **dérivée en permanence** des positions courantes via `shared/linkGeometry.js`, partagé backend/frontend : ne jamais la dupliquer. Supprimer un élément emporte ses liens en cascade (`deletedLinkIds`) ; `replaceElements` ramasse les liens orphelins.
- Passer par `mutateRoom` pour les mutations : copie de travail, incrément de `revision`, mise à jour de `updatedAt`, puis sauvegarde différée. Ne pas modifier directement les fichiers JSON réels.
- La persistance utilise un fichier temporaire puis `rename`. Un fichier existant illisible doit provoquer une erreur (**fail closed**) et ne jamais être remplacé par une salle de démonstration.
- `DATA_DIR` permet d’isoler les données. Les tests qui écrivent sur disque doivent utiliser un répertoire temporaire, jamais le dossier `data/` du développeur.

### Feuilles de personnage et journal

- Une fiche dynamique conserve un **snapshot de son template** et stocke ses valeurs séparément dans `values`. Supprimer un template du catalogue ne doit pas casser les fiches existantes (snapshot conservé). Modifier un template **migre** les fiches à la prochaine lecture de salle ou édition : `migrateSheetValues` (shared) conserve les valeurs compatibles, les autres retombent sur leurs défauts ; le catalogue est injecté dans `store.js` via `setTemplateCatalogProvider` (auth.js importe store.js, pas l'inverse).
- Les fiches dynamiques et historiques partagent `CharacterHeaderActions` : le bouton **Éditer** reste dans le header en lecture, sans doublon dans le footer, et le détachement conserve ses conditions actuelles.
- En mode édition d'une fiche (dynamique ou historique), les modifications sont **enregistrées automatiquement**, sans bouton « Enregistrer » ni « Annuler » : debounce `AUTO_SAVE_DEBOUNCE_MS` (`characterSheetShared.ts`) pour les saisies texte, envoi immédiat pour les contrôles discrets (select, case, lignes de table), patchs partiels ne contenant que les champs modifiés, validation par `validateSheetValues` avec repli champ par champ, envois sérialisés par chaîne de promesses, et flush à « Terminer », à la fermeture et au démontage. Le contexte de sauvegarde (personnage + callback) est capturé pour ne pas perdre ni mal router les valeurs en attente lors d'un changement de personnage. Les états et l'avatar sont sauvegardés aussitôt dans les deux modes. Ne pas réintroduire de bouton d'enregistrement explicite.
- Les formules sont analysées sans `eval`. Préserver la validation des schémas, des références, des types, des ressources et des champs réservés au MJ.
- Le journal utilise Crepe/Milkdown côté client et Yjs côté serveur. `yjsState` est un état binaire interne : ne pas l’exposer dans les projections REST/WebSocket de la salle.
- **Import de journals** : `POST /api/rooms/:roomId/notes/import` accepte `{ name, content }` pour un `.md`/`.markdown` (tout membre, journal public) ou `{ name, dataUrl }` pour un `.zip` (**MJ uniquement**, car création d’un dossier). `journalImport.js` borne l’archive, refuse les traversées de chemins, vérifie répertoire central, tailles réelles et CRC32, uploade les images reconnues et réécrit leurs références relatives via l’AST Markdown ; les embeds Obsidian `![[...]]` sont convertis en images standard, avec résolution racine ZIP, repli unique par nom de fichier et suppression du cache-buster `?…`/`#…` (y compris si le suffixe est littéral dans l’entrée ZIP), sans toucher au code ; les droits MJ sont revérifiés après l’await de décompression. `importJournalNotes` (store.js) crée notes et dossier en **une mutation atomique** et refuse un 101e dossier, comme `createFolder` pour les autres créations. Les data URL image sont uploadées et les paramètres `token`/`key`/`access_token` (mêmes encodés) des URL `/api/` importées sont retirés de tous les nœuds URL ; tout résidu fait échouer l’import : ne jamais stocker de data URL image ou de jeton dans le Markdown. Crepe utilise `proxyDomURL: authenticatedFileUrl` pour authentifier uniquement le `src` affiché. Toute évolution doit conserver les limites, les permissions et les tests d’atomicité.
- **Initialisation Yjs des journals** : les clients annoncent `hugginnInit=1` et écrivent `hugginn.markdownInitialized` avec le template dans une seule transaction. `journalCollab.js` ne synchronise d’abord qu’un initialisateur pour une note sans marqueur, puis libère/promeut les clients en attente ; ne pas réintroduire un `applyTemplate` avant `provider.synced` et le bind Crepe, ni une double application concurrente. Seul le marqueur termine l’initialisation : les clients historiques sont figés pendant le commit d’un client `hugginnInit` et ne peuvent pas libérer les autres avec un fragment, même vide. Un bail de 30 s (`HUGGINN_YJS_INIT_LEASE_MS`) ferme l’initialisateur inactif avec 4409 avant promotion.
- La visibilité des journals est réglée par le MJ : `visibility` (« public » par défaut, migration des anciennes notes dans `normalizeNote`) et `allowedUserIds` (joueurs autorisés si privé ; le MJ a toujours accès, sans y être listé). `canAccessNote` (roomModel.js) filtre les projections de salle, les routes REST `/notes`, les messages WebSocket `note:upsert`/`note:delete` et l’upgrade `/yjs` — 404 pour ne pas révéler l’existence d’un journal privé. `revokeUnauthorizedJournalClients` (journalCollab.js) ferme les canaux Yjs dont l’accès vient d’être retiré (code 4403, non retenté par y-websocket). Seuls le MJ peut modifier ces champs (403) et valider les membres (`noteVisibilityFields` dans index.js) ; `allowedUserIds` n’est projeté que pour le MJ (`projectNote`). Les notes `kind: 'card'` ne sont pas concernées par ce contrôle.
- Les vues détachées de fiches et de notes ont leurs propres connexions et doivent rester synchronisées avec la campagne.

## 5. Conventions de contribution

- Conserver le style existant : modules ES, guillemets simples, points-virgules, indentation de deux espaces, composants React fonctionnels et hooks.
- Frontend en TypeScript strict ; backend en JavaScript avec JSDoc ou commentaires uniquement lorsque cela apporte du contexte.
- Interface, messages utilisateur et documentation en français ; identifiants de code dans le style déjà utilisé.
- Tests avec `node:test` et `node:assert/strict`, colocalisés : `backend/src/*.test.js` et `frontend/src/*.test.mjs`.
- Extraire la logique métier pure lorsque c’est utile et couvrir les cas limites, les permissions et les migrations, pas seulement le cas nominal.
- Éviter les dépendances ou changements d’architecture inutiles. Ne pas introduire de framework de routage, de base de données ou de bundler sans besoin explicite.
- **Piège CSS des modales** : la classe `.modal` de base (views.css) n’a **aucun padding** — chaque modale l’ajoute via sa classe dédiée (`.admin-members-modal{padding:24px}`, `.note-visibility-modal{padding:22px 24px}`) ou via un wrapper de corps paddé (`.scene-form-body`, `.element-edit-body`, `.dice-systems-body`…). Toute nouvelle modale doit définir son padding, sinon son contenu est collé aux bords.
- Mettre à jour `README.md`, `docs/character-sheets.md`, les exemples ou la spécification OpenAPI lorsque le comportement public change.

## 6. Déroulement attendu d’une tâche

1. Vérifier `git status`, lire les éventuels `AGENTS.md` plus proches des fichiers et identifier les tests existants.
2. Lire le code et la documentation du domaine avant de modifier ; préserver le travail non commité et les comportements non concernés.
3. Traiter ensemble les couches nécessaires : validation/autorisation serveur, persistance ou projection, événements temps réel, client, types et tests.
4. Exécuter d’abord les tests ciblés, puis `npm test` et `npm run build`. Pour une modification visible, vérifier aussi le parcours utilisateur avec `npm run dev` lorsque l’environnement le permet.
5. Ne pas affirmer qu’une vérification a réussi si elle n’a pas été exécutée. Signaler explicitement les tests ou contrôles manuels impossibles.
6. Sauf demande explicite, ne pas committer, ne pas pousser, ne pas réinitialiser l’historique et ne pas toucher aux données réelles ni aux services partagés.
