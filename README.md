# Hugginn

Table de jeu de rôle collaborative en temps réel. Le projet contient un **frontend React/Vite**, un **backend Node/Express**, un canal **WebSocket** et une **API REST** ouverte aux outils externes.

## Fonctionnalités de cette version

- **Authentification par comptes** : le login administrateur est défini par la variable d’environnement `ADMIN_LOGIN` et son mot de passe est généré (ou défini via `ADMIN_PASSWORD`) au premier démarrage. Les autres comptes sont créés par l’administrateur depuis l’interface d’administration, avec un **login généré automatiquement puis modifiable**.
- **Interface d’administration** réservée à l’administrateur (`/admin`) : création de campagnes, création et gestion des utilisateurs, import validé de templates de feuilles de personnage en JSON, et association des utilisateurs aux campagnes.
- **Choix de campagne à la connexion** : chaque utilisateur ne voit que les campagnes qui lui ont été associées. Une fois dans une campagne (lien fixe `/campaign/<id>`), aucune information sur les autres campagnes n’est accessible, côté interface comme côté API et WebSocket.
- **Scènes multiples par campagne** : chaque scène possède son propre tableau blanc éditable. Les scènes publiques apparaissent dans la navigation des joueurs ; les scènes privées ne sont visibles que par leur administrateur créateur. L’admin peut activer une scène publique pour y déplacer tous les joueurs connectés, puis la réactiver pour les ramener. Il peut aussi **supprimer une scène** (corbeille dans le panel Scènes) avec son tableau blanc — impossible pour la dernière scène de la campagne ; les joueurs qui la consultaient sont replacés sur une autre scène.
- Board de campagne **extensible sans limite fixe** avec carte, grille, zoom, déplacement de la vue et curseurs distants. La vue se déplace à la **molette centrale**, au **clic droit maintenu** ou à la **barre Espace** + glisser (le menu contextuel est neutralisé sur le board). Les bornes suivent les éléments dans les quatre directions, y compris en coordonnées négatives, sans rétrécir lorsqu’un élément revient dans la zone initiale.
- Éléments partagés : jetons, images, notes, textes, formes, traits dessinés, **cartes** et **cadrans**. Les **formes** (outil Forme, touche R) se choisissent dans le sélecteur de la barre d’outils : rectangle, ovale, rond, triangle, losange, hexagone, étoile — avec **couleur de contour** et **couleur de fond** (ou fond transparent) éditables dans la fenêtre d’édition, qui permet aussi de changer le type de forme d’un élément existant.
- **Couleurs par défaut dans la barre d’outils** : deux sélecteurs de couleur définissent la **couleur principale** (appliquée aux textes, traits dessinés, contours de formes, tronçons remplis des cadrans, bordures de cartes et liens) et la **couleur secondaire** (appliquée en couleur de fond aux formes, cadrans et notes) des nouveaux éléments. Ce réglage est **local à chaque utilisateur** et persisté dans le navigateur, comme le volume de musique ; les couleurs restent modifiables élément par élément dans les fenêtres d’édition.
- Déplacement et **redimensionnement à huit poignées** des éléments, ou saisie précise de leur position et de leurs dimensions dans la fenêtre d’édition. Pendant un glisser, seul l’écran local bouge : la position n’est **synchronisée qu’au relâchement**, en une seule fois (les autres joueurs voient l’élément sauter à sa place finale, sans animation intermédiaire). Ajout d’images par **glisser-déposer** depuis l’ordinateur : le fichier est **enregistré sur disque** par le serveur et référencé par une **URL standard** dans l’élément (plus de data URL dans le JSON de la salle).
- **Sélection multiple** au Maj+clic ou par **rectangle** sur le fond, **groupes** (Ctrl+G bascule grouper/dégrouper, Ctrl+Maj+G dégroupe) déplaçables ensemble, **verrouillage de position** (Ctrl+Maj+L ; le serveur refuse toute modification géométrique d’un élément verrouillé) et **ordre d’affichage** : premier plan, dernier plan, avancer, reculer (Ctrl+[/], Ctrl+Maj+[/]). Les actions de la sélection sont réunies dans une **barre flottante posée à côté de l’élément sélectionné** (au-dessus, ou en dessous si la place manque) qui suit la caméra ; l’édition d’un élément se fait toujours par **double-clic**.
- **Rognage des images et jetons** : avec une image ou un jeton sélectionné, la barre flottante propose **Rogner** (rectangle ajusté à la souris sur l’élément, zones hors rectangle assombries, application via le bouton de validation ou Échap pour annuler — la boîte rétrécit sans déplacer le contenu, et les rognages se cumulent) et **Forme** (menu de rognage géométrique par clip CSS : ovale, cercle, triangle, losange, hexagone, étoile, ou « Aucune » pour revenir au rectangle). Le rognage est stocké dans `data.crop` (rectangle relatif cumulé) et `data.cropShape` (forme), synchronisé comme toute modification d’élément.
- **Copier / coller** des éléments (Ctrl+C, Ctrl+X, Ctrl+V — Cmd sur macOS) : la copie emporte les groupes complets et les liens dont les deux extrémités sont copiées ; le collage régénère les identifiants, décale les copies, conserve les groupes et recrée une **note neuve** pour chaque carte collée (contenu recopié, jamais partagé avec l’originale). Ces raccourcis sont ignorés dans les champs de saisie, où le copier/coller natif s’applique.
- **Cartes façon Miro** (outil Carte, touche C) : nom, couleur de bordure gauche et tags sur le board ; un clic sur une carte ouvre son panel dédié avec un éditeur riche **identique à celui du journal** (Crepe/Milkdown + Yjs, collaboratif en direct). Ce panel n’a **pas de bouton dans le rail** : il ne s’ouvre que depuis une carte du tableau. Le contenu de chaque carte vit dans une note liée (`kind: "card"`), masquée dans le journal et la recherche, et supprimée avec la carte.
- **Liens entre éléments** (outil Lien, touche L) : cliquez sur l’élément source puis sur la cible pour tracer une **courbe** (réglable, ou droite) avec **flèche à chaque bout** (départ, arrivée, les deux ou aucune) et un **libellé** à mi-courbe. Le lien **suit automatiquement** ses éléments lorsqu’ils sont déplacés ou redimensionnés — sa géométrie est recalculée en permanence depuis leurs positions. Double-clic sur le trait ou le libellé pour tout modifier ; supprimer un élément **emporte ses liens** en cascade. Avec exactement deux éléments sélectionnés, la barre de sélection propose aussi un bouton de création directe.
- **Lien vers (navigation)** : le bouton **Lien vers** (icône lien hypertexte) de la barre flottante d’un élément seul sélectionné entre en **prise de cible** — cliquez sur un élément du tableau, ou choisissez une **cible externe** dans le menu qui s’ouvre : **personnage** (ouvre sa fiche), **note du journal** (ouvre le panel Journal sur la note ; les notes de cartes en sont exclues) ou **scène** (rejoint la scène). Échap ou clic sur le fond annulent. Ensuite, un **clic simple sur la source** suit le lien : la vue se déplace et **zoome sur l’élément cible** (ajusté avec marge), ou la cible externe s’ouvre via les mêmes actions que la palette de recherche. Glisser déplace toujours l’élément, et **Maj+clic** ou le rectangle de sélection permettent de le sélectionner sans suivre le lien. Le bouton, alors actif, **supprime le lien** d’un clic. Le lien est stocké dans `data.linkTo` au format `kind:id` (`element:`, `character:`, `note:`, `scene:` ; les identifiants nus historiques restent lus comme des éléments) et synchronisé comme toute modification.
- **Cadrans** (outil Cadran, touche G) : jauge **ronde** (anneau) ou en **barre**, découpée en un nombre configurable de **tronçons visibles** que l’on **remplit les uns après les autres** d’un clic (un clic sur le dernier tronçon rempli le vide) jusqu’à ce que le cadran soit plein. Libellé affiché en dessous, **couleur de fond** et **couleur des tronçons remplis** configurables par double-clic.
- Post-it éditables par **double-clic** ou par leur bouton crayon. Texte, couleur et dimensions (`120 × 90` minimum) sont enregistrés après confirmation de l’API ; une erreur laisse la fenêtre ouverte pour réessayer.
- Import d’images par **glisser-déposer** sur la scène ou via le bouton **« Importer une image »** de la barre d’outils (fichier stocké sur disque, servi par URL — voir [Persistance](#persistance)) ; l’URL d’une image se modifie dans les propriétés de l’élément.
- **Journal collaboratif enrichi** : les notes du panel Journal s’éditent avec **Crepe** (éditeur WYSIWYG Markdown de l’écosystème Milkdown). Plusieurs personnes peuvent éditer la même note **en même temps** — le contenu est synchronisé en direct via **Yjs** (canal WebSocket `/yjs/<noteId>`, authentifié comme `/ws`), curseurs distants compris, et l’état est persisté dans la salle. Le bouton **Détacher** ouvre un journal synchronisé dans une fenêtre déplaçable ou, avec Ctrl/Cmd+clic, dans un second onglet (`/campaign/<id>/journal/<noteId>`). **Visibilité par journal (MJ)** : le bouton globe/cadenas d’une note (liste ou éditeur) la passe **publique** (toute la campagne) ou **privée** — un journal privé n’est visible et éditable que par le MJ et les joueurs cochés (`visibility: "private"` + `allowedUserIds` sur la note) ; les autres ne le voient ni dans les projections de salle ni dans la recherche, reçoivent un `404` sur les routes `/api/rooms/<id>/notes/<noteId>` et le canal `/yjs`, et leurs connexions Yjs ouvertes sont fermées (`4403`) si le MJ leur retire l’accès en cours d’édition. Seuls le MJ peut changer ces réglages (`403` sinon) ; les notes de contenu des cartes (`kind: "card"`) ne sont pas concernées.
- **Import de journals Markdown et ZIP** : le bouton **Importer** du panel Journal crée un journal public depuis un fichier `.md` ou `.markdown` (titre = nom du fichier sans extension). Tout membre peut importer un Markdown ; l’import `.zip` est réservé au **MJ**, car il crée un dossier de journal. L’archive produit un journal par Markdown, rangés dans un dossier portant le nom du ZIP. Les images PNG, JPEG, WebP, GIF et SVG qu’elle contient sont uploadées sur disque et les références relatives `![alt](images/…)` sont réécrites vers leur URL standard ; Crepe ajoute le jeton de session uniquement au moment de l’affichage. Voir [Import de journals Markdown et ZIP](#import-de-journals-markdown-et-zip).
- Présence des joueurs **dédoublonnée par compte** dans le panel Paramètres : plusieurs onglets ou popouts ne créent qu’une seule ligne. Le panel Personnages ne montre pas les connectés ; chat, lanceur de dés (`1d20`, `2d6+3`, etc.) et historique des jets restent disponibles.
- **Dés explosifs** dans les formules de jets : le suffixe **`e`** (`1d6e`) rend le dé explosif — s’il indique son **maximum**, on le relance **une fois** et on ajoute le résultat (la relance n’est pas explosive) ; le suffixe **`E`** (`1d6E`) le rend explosif **à répétition** — tant que le maximum sort, on relance et on ajoute, la relance étant explosive elle aussi (plafonné à 100 lancers par dé par sécurité). Les relances apparaissent dans le détail du jet et animent des dés 3D supplémentaires ; le suffixe est conservé dans la formule affichée (`groups[].explosive` vaut `once`/`repeat`).
- **Conservation et comptage des dés** : `3d10g1` lance 3d10 et conserve le meilleur dé ; `3d10l2` conserve les 2 moins bons ; `3d10>7` compte les dés strictement supérieurs à 7 ; `3d10<6` compte ceux strictement inférieurs à 6. Les suffixes `g`/`l` somment les dés conservés, tandis que `>`/`<` donnent un nombre de réussites. Les résultats bruts restent dans `results` et `groups[].results` pour le détail et l’animation 3D ; `groups[].keptResults`, `groups[].matchedResults` et `groups[].total` décrivent le calcul. Un réservoir de 0 dé est refusé.
- **Couleurs de dés imposées par la formule** : le suffixe **`#rrggbb`** en fin de groupe colore les dés 3D de ce groupe, indépendamment de la couleur du lanceur — `1d10#000000+1d10#ffffff` lance un d10 noir et un d10 blanc. La couleur se combine aux autres suffixes (`1d6e#ff0000`, `3d10g1#123456`) et reste visible dans la formule affichée (`groups[].color`).
- **Systèmes de dés déclaratifs de campagne** : le MJ définit dans le panel Paramètres (« Systèmes de dés ») des **jetons réutilisables** (ex. `dQin`) décrivant des dés colorés, des faces **0..N-1** (`min: 0`, le 0 valant 0 et non 10), une **formule de résultat** et des **drapeaux** (critiques…) évalués **sans `eval`** sur les rôles des dés. Exemple Qin : 2d10 Yin noir / Yang blanc, `result: "abs(yin - yang)"`, doubles = réussite critique, double 0 = maladresse. Le jeton s’utilise seul ou avec modificateurs (`dQin`, `dQin+2`, expressions de fiches type `dQin+{attribut}+{bonus}`) ; les dés s’animent aux couleurs du système et les drapeaux actifs s’affichent dans le détail du jet. Un template de fiche peut déclarer ses propres systèmes (clé `diceSystems`) : ils **rejoignent automatiquement la campagne** quand le template y est associé, et en sont retirés sinon. Voir [`examples/qin.json`](examples/qin.json) et [`docs/character-sheets.md`](docs/character-sheets.md).
- Feuilles de personnage dynamiques définies par sections et éléments typés (texte, nombres, listes de valeurs, booléens, ressources calculées, tables), avec jets 3D liés aux attributs. Les sections peuvent être regroupées en **onglets** via le champ `tab` de chaque section — l'exemple Fabula les répartit en Principale, Capacité, Inventaire et Background, la barre de résumé des ressources restant au-dessus des onglets et les actions de jet à droite de l'avatar. Les actions de jet peuvent déclarer des **paramètres** saisis dans une modale intermédiaire (ex. « Test d'attribut » : Attribut 1, Attribut 2, Bonus/Malus → `1d{attr1} + 1d{attr2} + {bonus}`), et un template peut déclarer des **états** applicables sur un personnage (ex. Ralenti : Dextérité −2 faces ; Enragé : Dextérité et Intuition −2) dont les bonus/malus alimentent les formules, les jets et les résumés sans modifier les valeurs stockées. Les champs `longtext` utilisent l’éditeur rich text Crepe/Milkdown et conservent leur contenu en Markdown. Les tables acceptent des colonnes `detail: true`, repliées par défaut dans chaque ligne — par exemple la description des compétences ou des arcana de Fabula, dont le nom et le niveau restent visibles. Les formules des fiches acceptent comparaisons, `if(...)` et agrégats de tables (`tableCountIf`, `tableSumIf`, `tableMaxIf`), utilisés par Fabula pour calculer les défenses via l'armure équipée. **Mode lecture** avec ressources − / +, **mode édition** complet à **enregistrement automatique** (les saisies partent seules après une courte pause ou aussitôt pour les listes et cases à cocher, sans bouton « Enregistrer » ; **Terminer** quitte l'édition), et association `ownerId` : un joueur ne modifie que ses personnages, l'admin les gère tous. Les anciennes fiches numériques restent compatibles et profitent de la même sauvegarde automatique. Le bouton **Éditer**, placé dans l’en-tête de la fiche, ouvre le mode édition. Le MJ dispose aussi d’une **corbeille** dans cet en-tête (en lecture) qui supprime le personnage de la campagne après confirmation. Le bouton **Détacher** ouvre une fiche synchronisée dans une fenêtre déplaçable ou, avec Ctrl/Cmd+clic, dans un second onglet. Voir [`docs/character-sheets.md`](docs/character-sheets.md), [`examples/fabula-ultima.json`](examples/fabula-ultima.json) et [`examples/lames-cruelles-sang-vertueux.json`](examples/lames-cruelles-sang-vertueux.json).
- **Panel Musique** (touche F7) : bibliothèque de pistes audio propre à la campagne. L’administrateur ajoute des fichiers audio par **glisser-déposer** ou **parcourir**, en leur donnant un **nom libre différent du nom du fichier**, les renomme, les supprime et **lance une musique diffusée pour toute la table** (lecture en boucle jusqu’à l’arrêt). Chaque joueur règle **son propre volume**, persisté localement. Le contenu audio est stocké en data URL dans la salle (10 Mo max par piste) mais servi à part par une route dédiée : les projections de salle ne transportent que les métadonnées. Si le navigateur bloque la lecture automatique, un bouton « Activer le son » apparaît.
- **Dossiers de personnages, musiques et journal (MJ)** : le MJ range les personnages du panel Personnages, les pistes de la bibliothèque musicale et les blocs-notes du panel Journal dans des **dossiers nommés** (bouton « Nouveau dossier », renommage inline, suppression qui rend ses éléments « sans dossier » sans les supprimer). Le rangement se fait **par glisser-déposer** (glisser une ligne sur un dossier — ou sur « Sans dossier » pour la retirer — avec surlignage de la cible) ou via le **menu de rangement** présent sur chaque ligne. Les dossiers sont des **données de campagne partagées** (`characterFolders` / `musicFolders` / `journalFolders`, un élément n’appartient qu’à un dossier au maximum) : toute la table voit le même rangement, mais seul le MJ le modifie (routes REST `/character-folders`, `/music-folders`, `/journal-folders`, `characters/:id/folder`, `music/:id/folder`, `notes/:id/folder` réservées, `403` sinon). Chaque dossier est **pliable/dépliable** d’un clic — l’état plié est un **réglage local à chaque utilisateur** (localStorage, par campagne et par collection), jamais synchronisé, comme le volume ou les layouts de panels. Supprimer un personnage, une piste ou une note le retire automatiquement de ses dossiers. Dans le journal, les notes de cartes ne sont pas rangeables, et un dossier ne contenant que des journals privés invisibles pour un lecteur ne lui est pas projeté (pas de fuite d’existence).
- **Panel Macro** (touche F8, réservé au MJ) : scripts **JavaScript** créés et exécutés depuis la partie. Une macro est le corps d'une fonction `async` recevant une API `api` (lecture de la salle, modification des fiches, modales de saisie — sélection de personnages, nombre, texte, confirmation —, jets de dés, chat, notifications). Deux macros d'exemple (« Attribuer des points Fabula », « Attribuer de l'XP ») sont semées au premier lancement. Les macros sont **stockées localement dans le navigateur** du MJ et leurs modifications passent par les API validées par le serveur. Voir [`docs/macros.md`](docs/macros.md).
- **Thèmes graphiques de campagne** : le MJ habille toute la table depuis le panel Paramètres (« Thème graphique ») — cinq thèmes : **Standard** (le thème historique), **Fantasy** (parchemin clair, encre brune et or — un thème **clair**, polices serif Cinzel/EB Garamond), **Science-fiction** (cyan spatial, Exo 2/Rajdhani), **Cyberpunk** (néons magenta et jaune, Orbitron/Share Tech Mono) et **Belle Époque** (rose poudré et sépia, Playfair Display/Cormorant Garamond). Le thème est une **donnée de campagne** comme les musiques : seul le MJ le change (route REST et message WebSocket réservées), il est diffusé dans chaque projection de salle et **appliqué par tous les clients** (couleurs via variables CSS, polices chargées à la demande, vues détachées comprises). Le thème standard reste identique à l'interface historique ; le dernier thème vu est mémorisé localement pour éviter un flash au rechargement. Les thèmes sombres et clairs partagent une recette de palette (`derivePalette` dans `frontend/src/themes.ts`) dont le mode « light » inverse les rampes de texte et d'accent ; des tests vérifient la lisibilité de chaque thème par **ratios de contraste WCAG** sur les paires texte/fond clés. Le MJ peut aussi **personnaliser les 15 couleurs de base** du thème courant depuis la même modale : aperçu local immédiat, « Appliquer à la table » diffuse à tous, et la personnalisation est effacée au changement de thème.
- Sauvegarde automatique de chaque salle sur le serveur ; l’état survit à un redémarrage.
- API REST documentée pour lire et modifier une salle depuis l’extérieur.

## Navigation et recherche

Le rail latéral permet d’ouvrir **plusieurs panneaux simultanément** (chat, dés, personnages, journal, scènes, joueurs et musique). Chaque panneau conserve sa position et sa taille, peut être déplacé ou redimensionné indépendamment, et passe au premier plan lorsqu’on l’utilise. Un clic sur son icône ou sur sa croix le replie sans fermer les autres. Le panel d’édition des **cartes** s’y ajoute lorsqu’on clique une carte du tableau, sans bouton dédié dans le rail. Les **fiches de personnage** s’ouvrent également dans leur propre panel flottant, déplaçable et redimensionnable, sans modale ni backdrop : le plateau et les autres panels restent accessibles. Les animations de **dés 3D passent au-dessus de tous les panels flottants** (journal, fiches, chat, etc.), tout en restant sous les modales ordinaires et les notifications.

Les touches **F1 à F8** basculent respectivement **Chat**, **Tour à dés**, **Personnages**, **Journal**, **Scène**, **Paramètres**, **Musique** et **Macro** (ce dernier réservé au MJ, masqué pour les joueurs). Ces panels peuvent aussi être ouverts ou fermés depuis la palette de recherche.

Les raccourcis des outils du tableau (`V`, `H`, `D`, `N`, `T`, `R`, `G`, `C`, `L`) ne sont pris en compte que lorsque le focus est dans le tableau blanc. Cliquez dans sa zone pour les réactiver après avoir utilisé un panel ; ils ne modifient plus l’outil actif depuis une feuille de personnage ou un autre panel.

La palette **Ctrl+Espace** recherche les panels, les personnages, les éléments de la scène consultée, les scènes, les notes du journal et les **musiques**. Sélectionner un élément, notamment une image, **centre le viewport sur cet élément sans modifier le zoom**. Une scène propose **Afficher** pour la consulter individuellement ; un administrateur dispose aussi de **Activer** pour la diffuser à toute la campagne (une scène privée doit d’abord être rendue publique). Une musique propose **Ouvrir le panel Musique** pour tous, et pour l’administrateur **Diffuser pour toute la table** — ou **Arrêter la diffusion** si la piste est déjà en cours — qui lance la lecture directement depuis la palette.

Dans la palette, **↑ / ↓** parcourt les propositions en ignorant celles qui sont désactivées, avec bouclage aux deux extrémités. **Entrée** valide la proposition active et **Échap** ferme la palette. Le focus reste dans le champ de recherche : les caractères saisis après une navigation prolongent la requête.

Deux commandes rapides sont disponibles dans la palette :

- `/msg votre message` envoie le message dans le chat et ouvre le panel Chat sans fermer les autres ;
- `/roll 1d6` lance la formule avec le même chemin que le lanceur de dés, y compris le résultat partagé, les erreurs et l’animation 3D, puis ouvre le panel Dés.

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

Le serveur Vite redirige `/api` et `/ws` vers le backend. Les données locales sont écrites dans `data/<salle>.json` et `data/auth.json` (ce dossier est ignoré par Git).

## Authentification et administration

Au **premier démarrage**, le compte administrateur est créé à partir de `ADMIN_LOGIN` (défaut : `admin`). Son mot de passe est soit fourni par `ADMIN_PASSWORD`, soit **généré puis affiché une seule fois dans les logs du backend** :

```text
PREMIER DÉMARRAGE — compte administrateur créé
  Login        : admin
  Mot de passe : mbda-7veh-rhgb
```

Puis :

1. Connectez-vous sur <http://localhost:5173> avec ce compte.
2. Ouvrez **/admin** (bouton « Administration ») pour :
   - **créer des campagnes** (identifiant + nom ; la salle est initialisée vide) ;
   - **créer des utilisateurs** : le login (dérivé du nom, modifiable ensuite) et le mot de passe sont générés, à transmettre au joueur ;
   - **importer des templates de feuilles de personnage** en JSON v1, puis les **modifier** (icône crayon) : les fiches existantes migrent vers la nouvelle version à leur prochaine ouverture en conservant leurs valeurs compatibles ;
   - **associer des templates à une campagne** via le bouton « Templates » : seuls ceux cochés seront proposés dans **Personnages → Nouveau personnage** ;
   - **associer des utilisateurs à une campagne** via le bouton « Joueurs » de chaque campagne.
3. Les joueurs se connectent avec leurs identifiants, **choisissent leur campagne**, puis arrivent sur la scène en cours. Le lien fixe **`/campaign/<identifiant>`** mène directement au cœur de la campagne une fois authentifié (et autorisé).

Côté serveur, les routes `/api/rooms/*` et le WebSocket `/ws` exigent une session dont l’utilisateur a accès à la campagne demandée ; `/api/admin/*` est réservé au rôle `admin`. Les sessions sont des jetons `Bearer` (ou paramètre `token` pour le WebSocket et pour les URL d’images uploadées, une balise `<img>` ne pouvant pas poser d’en-tête `Authorization` — le frontend ne l’utilise que pour ces fichiers), conservés 7 jours dans `data/auth.json`. Les mots de passe sont hachés en `scrypt` et ne sont jamais exposés par l’API.

## Scènes et déroulement de partie

Dans une campagne, la sidebar **Scènes** distingue deux états :

- **ICI** : la scène que vous consultez personnellement ;
- **ACTIVE** : la scène diffusée à toute la campagne.

L’administrateur clique sur **Nouvelle scène**, puis choisit son nom, son chapitre, sa visibilité et la **couleur de fond du tableau** (sélecteur de couleur, avec option « Suivre la couleur du thème » qui aligne le fond sur le thème graphique de la campagne) :

- **Visible par tous** : les joueurs la voient dans leur navigation et peuvent la consulter librement. Leur navigation est individuelle et ne change pas la scène active des autres.
- **Privée** : seule l’administrateur créateur la voit, dans l’interface comme dans les projections API/WebSocket. Elle sert à préparer un tableau blanc sans le révéler.

Le bouton **Activer** (icône lecture) déplace tous les joueurs connectés vers une scène publique, après confirmation. Il reste disponible sur la scène déjà active pour **réactiver** et ramener les joueurs qui consultent ailleurs. Une scène privée ne peut pas être activée : il faut d’abord la rendre visible. Si une scène active devient privée, les joueurs en sont retirés et replacés sur une scène publique.

Chaque scène conserve indépendamment son `board` et ses `elements`. Les personnages, messages et jets restent partagés par toute la campagne. Les anciennes salles sont migrées automatiquement vers une première scène publique contenant leur board et leurs éléments existants.

La **couleur de fond du tableau** se règle dans la configuration de scène (création ou édition, MJ uniquement) : un sélecteur de couleur, ou l'option « Suivre la couleur du thème » qui aligne le fond sur le thème graphique de la campagne. Côté API, le champ `backgroundColor` (hex `#rrggbb`, ou `""` pour le thème) est accepté par `POST /api/rooms/<id>/scenes` et `PATCH /api/rooms/<id>/scenes/<sceneId>` — une valeur invalide est refusée (400). Il est **réservé au MJ** : la route `PUT /api/rooms/<id>/board` et le message WebSocket `board:update` l'ignorent pour les joueurs, qui gardent la main sur la grille et les dimensions du board. La couleur est projetée dans chaque scène (`scenes[].backgroundColor`) et dans le `board` de la salle.

```bash
npm run build       # vérifie le backend et compile le frontend
npm test            # tests auth, scènes, temps réel, géométrie et interactions frontend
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

Les ports sont configurables avec `WEB_PORT` et `API_PORT`, et le compte administrateur avec `ADMIN_LOGIN` / `ADMIN_PASSWORD` (voir `.env.example`). Au premier démarrage, pensez à relever le mot de passe généré dans `docker compose logs backend`.

## API REST externe

La salle de démonstration est `aldor`. Toutes les réponses sont en JSON. Les identifiants de salle acceptent les lettres, chiffres, `_` et `-`. **Toutes les routes `/api/rooms/*` nécessitent une authentification** (jeton de session ou `x-api-key`, voir plus bas) ; les exemples ci-dessous supposent le jeton dans l’en-tête `Authorization: Bearer $TOKEN`.

### Lire une salle

```bash
curl http://localhost:3001/api/rooms/aldor -H "Authorization: Bearer $TOKEN"
```

La réponse contient `board`, `elements`, `characters`, `messages`, `rolls`, `scenes`, `sceneId`, `activeSceneId` et `revision`. `board` et `elements` décrivent uniquement la scène consultée ; `scenes` ne contient que les scènes autorisées pour l’utilisateur. `board.width` et `board.height` décrivent la carte d’origine ; `board.bounds` (`minX`, `minY`, `maxX`, `maxY`) décrit le monde extensible. Après chaque ajout ou `PATCH` d’élément, le serveur agrandit automatiquement ces bornes avec une marge de 80 unités, sans plafond fixe et sans les rétrécir.

### Lire et gérer les scènes

```bash
# Scènes visibles pour l’utilisateur et scène active de la campagne
curl http://localhost:3001/api/rooms/aldor/scenes -H "Authorization: Bearer $TOKEN"

# Consulter une autre scène accessible sans changer la scène active
curl 'http://localhost:3001/api/rooms/aldor?scene=SCENE_ID' -H "Authorization: Bearer $TOKEN"

# Créer une scène (administrateur)
curl -X POST http://localhost:3001/api/rooms/aldor/scenes \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "name": "Le donjon", "chapter": "Chapitre 4", "visibility": "public" }'

# Changer sa visibilité : public ou private (administrateur créateur si privée)
curl -X PATCH http://localhost:3001/api/rooms/aldor/scenes/SCENE_ID \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "visibility": "private" }'

# Activer une scène publique et déplacer tous les joueurs (administrateur)
curl -X POST http://localhost:3001/api/rooms/aldor/scenes/SCENE_ID/activate \
  -H "Authorization: Bearer $TOKEN"

# Supprimer une scène et son tableau blanc (administrateur)
curl -X DELETE http://localhost:3001/api/rooms/aldor/scenes/SCENE_ID \
  -H "Authorization: Bearer $TOKEN"
```

La suppression d'une scène est refusée (`400`) pour la **dernière scène** de la campagne. Si la scène supprimée était active, une autre scène publique prend le relais et les clients qui la consultaient sont replacés (message `scene:changed`). Les notes de contenu des cartes qu'elle contenait (`kind: "card"`) sont supprimées avec elle, sauf si une scène restante les référence encore (`deletedNoteIds` dans la réponse).

Les routes de board et d’éléments ciblent la scène active par défaut. Ajoutez `?scene=SCENE_ID` pour cibler explicitement une autre scène accessible.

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

Types acceptés par le frontend : `token`, `image`, `note`, `shape`, `text`, `draw`, `card`, `link`, `gauge`.

Chaque élément peut porter `locked: true` (position verrouillée : le serveur refuse les `PATCH` qui modifient `x`, `y`, `width`, `height`, `rotation` ou les points d’un dessin tant que `locked` n’est pas repassé à `false`) et `groupId` (identifiant de groupe partagé ; `groupId: null` dissocie l’élément). Une carte (`type: "card"`) porte dans `data` : `label` (nom, aligné sur le titre de sa note liée), `color` (bordure gauche, format `#rrggbb`), `tags` (tableau de chaînes) et `noteId` (note de contenu, créée automatiquement à l’ajout si absente).

Un lien (`type: "link"`) relie deux éléments de la même scène par `data.from` et `data.to` (ids existants, distincts, qui ne sont pas eux-mêmes des liens — sinon `400`). Son `data` accepte aussi : `label` (libellé à mi-courbe), `color`, `strokeWidth` (1–12), `curve` (courbure signée en fraction de la distance, −1..1, 0 = trait droit), `arrowFrom` / `arrowTo` (flèches aux extrémités), `dashed` et `fontSize` (8–48). Le rectangle `x`/`y`/`width`/`height` stocké est **recalculé par le serveur** à chaque mutation depuis la géométrie courante : il ne sert que de repli, la géométrie réelle étant dérivée en permanence des positions des extrémités. Supprimer un élément supprime **en cascade** les liens attachés (`deletedLinkIds` dans la réponse) ; `PUT /elements` ramasse les liens dont une extrémité a disparu.

Un cadran (`type: "gauge"`, outil Cadran, touche G) est une jauge divisée en tronçons que l’on remplit les uns après les autres : sur le board, un clic sur un tronçon remplit jusqu’à lui et un clic sur le dernier tronçon rempli le vide. Son `data` porte `gaugeShape` (`"round"` pour un anneau, `"bar"` pour une barre), `segments` (nombre de tronçons, 1–24), `filled` (tronçons remplis, borné à `segments`), `color` (couleur des tronçons remplis), `fill` (couleur de fond) et `label` (libellé affiché en dessous). Double-clic pour tout modifier.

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

Autres routes : `POST /api/rooms/:roomId/messages`, `PUT /api/rooms/:roomId/elements` (remplacement complet), `GET /api/rooms/:roomId/rolls`.

### Feuilles de personnage dynamiques

- `PUT /api/admin/campaigns/:campaignId/templates` associe des templates à une campagne avec `{ "templateIds": ["..."] }` (administrateur).
- `GET /api/rooms/:roomId/character-templates` liste uniquement les templates associés à la campagne, avec les champs MJ filtrés pour les joueurs.
- `POST /api/rooms/:roomId/characters` crée une fiche depuis un template associé et `{ "templateId": "...", "name": "..." }` ; le joueur créateur devient propriétaire.
- `GET /api/rooms/:roomId/members` liste les joueurs associables (administrateur).
- `PATCH /api/rooms/:roomId/characters/:characterId/owner` associe ou dissocie un personnage avec `{ "ownerId": "..." }` ou `null` (administrateur).
- `PATCH /api/rooms/:roomId/characters/:characterId` modifie une fiche par son propriétaire ou l'admin, par exemple `{ "values": { "dex": 12 } }` ou `{ "states": ["ralenti"] }` pour appliquer/retirer des états (liste complète d'identifiants d'états du template ; le droit d'éditer la fiche suffit, y compris pour retirer un état posé par le MJ).
- `DELETE /api/rooms/:roomId/characters/:characterId` supprime un personnage (administrateur uniquement, y compris pour les fiches des joueurs).

Le format `hugginn.character-sheet` v1, les types d’éléments, les listes `select` (dont les dés `d6` à `d12`), les formules et les droits MJ sont documentés dans [`docs/character-sheets.md`](docs/character-sheets.md). Chaque personnage conserve un snapshot de son template : sa fiche reste utilisable après suppression du template du catalogue.

### Musiques de campagne

```bash
# Bibliothèque (métadonnées) et lecture en cours — tout membre de la campagne
curl http://localhost:3001/api/rooms/aldor/music -H "Authorization: Bearer $TOKEN"

# Ajouter une piste : nom libre + data URL audio/* de 10 Mo max (administrateur)
curl -X POST http://localhost:3001/api/rooms/aldor/music \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "name": "Ambiance crypte", "dataUrl": "data:audio/mpeg;base64,..." }'

# Streamer le contenu audio d'une piste (binaire, Content-Type audio/*)
curl http://localhost:3001/api/rooms/aldor/music/TRACK_ID/audio -H "Authorization: Bearer $TOKEN" -o piste.mp3

# Renommer / supprimer une piste (administrateur ; la suppression arrête la lecture si la piste était diffusée)
curl -X PATCH http://localhost:3001/api/rooms/aldor/music/TRACK_ID \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{ "name": "Nouveau titre" }'
curl -X DELETE http://localhost:3001/api/rooms/aldor/music/TRACK_ID -H "Authorization: Bearer $TOKEN"

# Lancer ou arrêter la lecture diffusée à toute la campagne (administrateur)
curl -X PUT http://localhost:3001/api/rooms/aldor/music/playback \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "trackId": "TRACK_ID", "playing": true }'
```

La bibliothèque (`musicTracks`) et la lecture (`musicPlayback`) sont propres à la **campagne**, comme les messages et les jets : elles apparaissent dans chaque projection de salle, mais **sans la data URL audio**, volumineuse, qui n'est servie que par la route `/audio`. Le volume sonore est un réglage **local à chaque client** (persisté dans le navigateur), jamais partagé.

### Thème graphique de la campagne

```bash
# Appliquer un thème à toute la campagne (MJ) — standard, fantasy, scifi,
# cyberpunk ou belle-epoque ; tout identifiant inconnu est refusé (400).
curl -X PUT http://localhost:3001/api/rooms/aldor/theme \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "theme": "fantasy" }'
```

Le thème (`theme`) est une donnée de **campagne** : il apparaît dans chaque projection de salle (`GET /api/rooms/<id>`) et est diffusé à tous les clients connectés à chaque changement (message WebSocket `theme:set`, réservé au MJ, avec repli HTTP ci-dessus). Chaque client l'applique à son interface : couleurs pilotées par les variables CSS `--bg`, `--panel`, `--accent`, `--text`… (définies dans `frontend/src/styles/base.css` pour le standard, surchargées en ligne par `frontend/src/themes.ts` pour les autres thèmes), polices Google Fonts chargées à la demande, et attribut `data-theme` sur `<html>` pour les retouches dédiées (`frontend/src/styles/themes.css`). Les anciennes salles sans champ `theme` retombent sur `standard`.

**Personnalisation des couleurs (MJ).** Depuis la même modale, le bouton « Personnaliser les couleurs » déplie les 15 couleurs de base du thème courant (fonds, textes, accents). Toute la palette dérivée suit chaque retouche : l'aperçu est **local et immédiat**, puis « Appliquer à la table » diffuse le résultat à toute la campagne ; « Réinitialiser les couleurs » ramène le thème pur, et fermer la modale sans appliquer annule l'aperçu. Côté API, la même route `PUT /api/rooms/<id>/theme` (et le message `theme:set`) accepte un champ `custom` en plus ou à la place de `theme` : un objet creux de surcharges `clé → couleur hex` parmi `bg`, `panel`, `panelRaised`, `line`, `text`, `textSoft`, `textMuted`, `textFaint`, `textGhost`, `textWarm`, `accent`, `accentBright`, `gold`, `green`, `danger` (par exemple `{ "custom": { "accent": "#ff0000" } }`, ou `null` pour effacer). Une clé inconnue ou un hex invalide est refusé (400), un joueur reçoit 403. La personnalisation est stockée dans `themeCustom` (projetée à tous les clients, assainie à la lecture pour les anciennes salles) et **effacée au changement de thème**, sauf si `custom` est fourni dans le même message. Côté client, `paletteForTheme(id, custom)` fusionne les surcharges avec les bases du thème avant de dériver la palette (`effectiveBases` et `customFromDraft` dans `frontend/src/themes.ts` calculent le brouillon et le diff épars de la modale) ; le standard personnalisé dérive ainsi une palette approchée depuis ses bases historiques, tandis que le standard sans personnalisation garde les valeurs exactes du CSS.

### Import de journals Markdown et ZIP

Depuis **Journal → Importer**, choisissez un fichier `.md`, `.markdown` ou `.zip`. Un Markdown ouvre directement le journal créé ; un ZIP laisse afficher son nouveau dossier et tous les journals importés. Les journals importés sont **publics** et leur auteur est le compte courant. Le titre repris est le nom du fichier sans son extension.

```bash
# Un Markdown : tout membre de la campagne
curl -X POST http://localhost:3001/api/rooms/aldor/notes/import \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "name": "Compte rendu.md", "content": "# Session 1\n\nLe groupe…" }'

# Une archive ZIP : MJ uniquement (data URL base64 du fichier binaire)
curl -X POST http://localhost:3001/api/rooms/aldor/notes/import \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "name": "Campagne.zip", "dataUrl": "data:application/zip;base64,..." }'
```

La réponse `201` contient `{ notes, folder, imageCount, ignoredCount }` (`folder` vaut `null` pour un Markdown seul). Pour un ZIP, le dossier et toutes les notes sont créés **en une seule mutation** : une erreur ne laisse pas d’import partiel. Un joueur qui tente un import ZIP reçoit `403`, car la création de dossiers est réservée au MJ.

Dans l’archive, les chemins relatifs à chaque Markdown sont résolus pour retrouver les images, y compris les références Markdown de type `![alt][id]`, les balises `<img src="…">` et les embeds Obsidian `![[image.webp]]` ou `![[image.webp?1746037569717]]` (avec alias `|texte` facultatif). Pour un embed Obsidian, la racine du ZIP est essayée avant le dossier du Markdown ; un nom nu est recherché dans tous les dossiers, dont `zz_asset-files`, uniquement s’il est unique. Le suffixe `?…` ou `#…` sert de cache-buster et est ignoré pour retrouver le fichier, tandis qu’une entrée ZIP contenant littéralement ce suffixe est également reconnue. Un embed résolu est converti en image Markdown standard ; les embeds dans le code inline ou les blocs de code ne sont pas modifiés. Les URL externes et les images absentes de l’archive sont laissées intactes. Toutes les images reconnues (PNG, JPEG, WebP, GIF, SVG) sont enregistrées dans `DATA_DIR/uploads/<salle>/`, puis servies par la route d’upload authentifiée habituelle. Les data URL image présentes dans un Markdown sont également uploadées, sans tenir compte de la casse du schéma. Les paramètres `token`, `key` et `access_token` (y compris encodés) des URL `/api/` sont retirés des images, liens, définitions et attributs HTML ; un résidu dans une URL fait échouer l’import. Le Markdown stocké ne contient donc ni image inline ni jeton de session : `proxyDomURL` de Crepe ajoute le jeton seulement au `src` affiché.

Limites : **100 000 caractères par Markdown**, **10 Mo pour le ZIP compressé**, **50 Mo décompressés**, **200 entrées d’archive** et **10 Mo par image**. Les autres fichiers de l’archive sont ignorés et comptés dans `ignoredCount`. Le répertoire central, les tailles réelles décompressées et les CRC32 sont vérifiés avant toute écriture ; les archives ZIP64 ou multi-disques sont refusées. Les droits MJ sont revérifiés après la décompression asynchrone.

À l’ouverture d’un journal sans marqueur d’initialisation, les clients qui annoncent `hugginnInit=1` élisent un seul initialisateur. Celui-ci écrit le contenu et le marqueur `hugginn.markdownInitialized` dans **une même transaction Yjs** ; les autres clients attendent ce commit avant de synchroniser leur éditeur, ce qui évite une double application du Markdown lors de deux ouvertures simultanées. Si l’initialisateur se déconnecte, le client suivant est promu ; après **30 secondes** sans commit (`HUGGINN_YJS_INIT_LEASE_MS` permet d’ajuster ce délai), il est fermé avec le code `4409` et cède la main. Les clients historiques sans ce paramètre conservent le protocole y-websocket lorsqu’ils sont seuls, mais sont mis en attente pendant une initialisation `hugginnInit` : seul le marqueur peut libérer les clients.

### Images du board (uploads sur disque)

```bash
# Enregistrer une image sur disque : data URL image/* de 10 Mo max
# (PNG, JPEG, WebP, GIF, SVG) — tout membre de la campagne.
# Réponse : { id, url, name, mimeType, size } avec url = /api/rooms/<salle>/uploads/<fichier>
curl -X POST http://localhost:3001/api/rooms/aldor/uploads \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "name": "Donjon", "dataUrl": "data:image/png;base64,..." }'

# Référencer l'image dans un élément : data.image = l'URL retournée
curl -X POST http://localhost:3001/api/rooms/aldor/elements \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "type": "image", "x": 100, "y": 100, "width": 180, "height": 180, "rotation": 0, "data": { "image": "/api/rooms/aldor/uploads/FICHIER.png" } }'

# Servir le fichier (binaire) : en-tête Bearer, ou ?token= pour une balise <img>
curl "http://localhost:3001/api/rooms/aldor/uploads/FICHIER.png?token=$TOKEN" -o image.png
```

Une data URL d'image envoyée directement dans un élément (ancien client, champ collé) est **migrée automatiquement** côté serveur : la salle et les diffusions ne conservent que l'URL standard.

### Appels externes et clé API

Les routes `/api/rooms/*` exigent par défaut une **session utilisateur** ayant accès à la campagne :

```bash
# 1. Ouvrir une session
TOKEN=$(curl -s -X POST http://localhost:3001/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{ "login": "admin", "password": "..." }' | jq -r .token)

# 2. Appeler l’API avec le jeton
curl http://localhost:3001/api/rooms/aldor -H "Authorization: Bearer $TOKEN"
```

Pour les outils externes sans compte, définir `API_KEY` côté backend permet de passer l’en-tête `x-api-key` **en alternative à la session** pour lire et modifier les **scènes publiques** de `/api/rooms/*` :

```bash
curl http://localhost:3001/api/rooms/aldor -H 'x-api-key: ma-cle-secrete'
```

`API_KEY` est un secret réservé au backend : ne jamais l’exposer dans le frontend ou une variable `VITE_*`. Elle ne donne accès à aucune scène privée ni aux routes d’administration. Pour un déploiement public, placer aussi l’application derrière HTTPS.

## Temps réel

Le client se connecte à (jeton de session obligatoire ; une clé API valide en paramètre `key` est acceptée pour les outils externes sur les scènes publiques uniquement) :

```text
/ws?room=aldor&name=Armand&token=<jeton-de-session>&scene=SCENE_ID
```

Le paramètre `scene` initial est facultatif. Messages client pris en charge : `scene:join` (navigation individuelle), `scene:activate` (admin), `element:add`, `element:update`, `element:delete`, `elements:patch` (patchs unitaires groupés `{ patches: [{ id, patch }] }`, une seule révision), `elements:replace`, `board:update`, `message:add`, `roll`, `character:update`, `music:playback` (admin : `{ trackId, playing }`), `music:track:delete` (admin : `{ id }`), `cursor`, `ping`.

**Acquittement des mutations (seq/ack)** : `element:update` et `elements:patch` peuvent porter un `seq` numérique. Le serveur conserve la dernière séquence traitée avec succès pour chaque connexion et la renvoie dans chaque message `state` sous forme d'`ack` (propre à chaque client). Le client frontend s'en sert pour garder ses patchs optimistes (glisser, redimensionnement…) affichés tant qu'ils ne sont pas acquittés : l'écho de ses propres envois ne fait jamais « reculer » un élément, même en enchaînant les mouvements plus vite que la latence réseau, pendant que les changements des autres joueurs restent toujours appliqués. Une mutation rejetée produit une erreur portant son `seq` et n'avance pas l'`ack`.

Le serveur envoie à chaque client une projection `state` filtrée pour sa scène courante et ses permissions, jamais la collection complète des tableaux blancs. `scene:activated` force la bascule collective, y compris lors d’une réactivation du même identifiant. Les présences et curseurs sont isolés par scène. Le serveur conserve une présence technique par connexion pour les curseurs, tandis que les compteurs et la liste du rail frontend sont agrégés par `userId` : les onglets multiples d’un même compte ne sont donc pas comptés plusieurs fois. Cette approche simple privilégie la cohérence de la démonstration ; une évolution vers des opérations CRDT pourra être ajoutée pour des boards très volumineux.

## Persistance

`backend/src/store.js` conserve les campagnes en mémoire et programme une écriture JSON atomique (fichier temporaire puis `rename`) après chaque mutation. Chaque fichier contient un tableau `scenes` avec le `board` et les `elements` propres à chaque scène, ainsi que `activeSceneId`. `backend/src/roomModel.js` assure la migration des anciens fichiers et les projections filtrées par utilisateur. `DATA_DIR` permet de changer l’emplacement :

```bash
DATA_DIR=/tmp/hugginn-data PORT=3001 node backend/src/index.js
```

Les images importées sur le board ou dans les journals sont **enregistrées sur disque** dans `DATA_DIR/uploads/<salle>/` et référencées par une **URL standard** (`/api/rooms/<salle>/uploads/<fichier>`) : le JSON de la salle et les diffusions temps réel ne transportent plus les data URL volumineuses. À la lecture d’une salle comme à chaque mutation, les éventuelles data URL d’images restantes (anciennes salles, champ image collé) sont **migrées automatiquement** vers le disque. Les formats acceptés sont PNG, JPEG, WebP, GIF et SVG (10 Mo max) ; les SVG sont servis avec une CSP qui interdit tout script. La route `GET /api/rooms/:roomId/uploads/:fichier` exige une session ayant accès à la campagne (jeton `Bearer` ou `?token=` pour les balises `<img>`). Les musiques gardent leur data URL en salle (servie à part) et les avatars leur validation dédiée. Par sécurité, un fichier JSON existant mais illisible provoque une erreur et n’est jamais remplacé par une salle de démonstration : il faut le restaurer ou le corriger avant de relancer la campagne.

## Structure

```text
├── backend/
│   ├── src/index.js       # Express, routes REST et WebSocket authentifié
│   ├── src/auth.js        # comptes, sessions scrypt, campagnes, templates
│   ├── src/authRoutes.js  # routes /api/auth et /api/admin, contrôle d’accès
│   ├── src/roomModel.js   # scènes, migration et projections filtrées
│   ├── src/store.js       # campagnes, tableaux blancs et persistance atomique
│   ├── src/uploads.js     # images du board et des journals, service et migration
│   ├── src/journalImport.js # import Markdown/ZIP, références d’images et limites
│   ├── src/geometry.js    # bornes extensibles et limites des éléments
│   ├── src/dice.js        # moteur de jets
│   └── src/seed.js        # campagne de démonstration et salles vides
├── frontend/
│   ├── src/pages/         # connexion, choix de campagne, administration
│   ├── src/components/    # board, panneaux, modales et vues
│   ├── src/auth.tsx       # contexte de session (jeton en localStorage)
│   ├── src/router.ts      # routage /, /admin, campagnes et fiches détachées
│   ├── src/HugginnApp.tsx # état et synchronisation client
│   ├── src/search.ts      # recherche, scènes, journal et commandes /msg /roll
│   ├── src/panelShortcuts.ts # raccourcis F1–F8 et métadonnées des panels
│   ├── src/styles/        # design responsive
│   └── public/            # carte et illustrations locales
├── shared/                # fiches, formules et géométrie des liens partagées API/frontend
├── docs/                  # feuilles de personnage et API des macros
├── examples/              # template Fabula Ultima importable
├── data/                  # persistance locale (ignorée par Git), uploads/ inclus
├── docker-compose.yml
└── package.json           # workspaces et commandes communes
```
