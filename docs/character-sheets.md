# Feuilles de personnage dynamiques

Hugginn accepte des templates JSON au format **`hugginn.character-sheet`, version 1**. Un template décrit la structure de la fiche ; les valeurs saisies par les joueurs sont stockées séparément dans chaque personnage.

Un exemple complet est disponible dans [`examples/fabula-ultima.json`](../examples/fabula-ultima.json). Il peut être importé depuis **Administration → Templates de personnages → Fichier JSON**.

## Principe

```text
Template (structure et valeurs par défaut)
  └── sections[]
        └── elements[] : text, number, select, boolean, computed, resource, table…

Personnage (instance du template)
  ├── sheet : copie du template à la création
  └── values : valeurs typées indexées par l'id des éléments
```

La copie du template dans le personnage fige sa structure : supprimer un template du catalogue ne casse pas les fiches déjà créées. Les anciens personnages à `stats` numériques conservent leur ancienne fiche.

## Structure minimale

```json
{
  "format": "hugginn.character-sheet",
  "version": 1,
  "id": "mon-systeme",
  "name": "Mon système",
  "summary": {
    "name": "name",
    "level": "niveau",
    "hitPoints": "pv"
  },
  "sections": [
    {
      "id": "principal",
      "title": "Personnage",
      "columns": 2,
      "elements": [
        { "id": "name", "label": "Nom", "type": "text", "required": true, "default": "Aventurier" },
        { "id": "niveau", "label": "Niveau", "type": "number", "min": 1, "max": 20, "default": 1 },
        { "id": "pv", "label": "Points de vie", "type": "resource", "max": { "formula": "10 + niveau" }, "starts": "full" }
      ]
    }
  ]
}
```

- Les identifiants commencent par une lettre et acceptent ensuite lettres, chiffres, `_` et `-`.
- Les identifiants d'éléments sont uniques dans tout le template : ils servent de clés dans `values`.
- `columns` définit la grille de la section (1 à 6). Les tables et zones de texte long occupent toute la largeur ; `wide: true` force ce comportement pour un autre élément.
- `summary` est facultatif. Il relie les informations utilisées dans la liste des personnages : `name`, `subtitle`, `level` et `hitPoints` (qui doit désigner une `resource`).

## Attributs avec une liste de valeurs

Le type **`select`** sépare la valeur stockée du libellé affiché. C'est le cas à utiliser pour des dés, des rangs, des alignements ou toute énumération.

```json
{
  "id": "dex",
  "label": "Dextérité",
  "type": "select",
  "default": 8,
  "roll": "1d{dex}",
  "options": [
    { "value": 6, "label": "d6" },
    { "value": 8, "label": "d8" },
    { "value": 10, "label": "d10" },
    { "value": 12, "label": "d12" }
  ]
}
```

Ici, le joueur voit **d6, d8, d10, d12**, tandis que la fiche enregistre `8`. Les formules et les jets peuvent donc utiliser directement `dex`. Une liste purement textuelle fonctionne de la même façon :

```json
{
  "id": "rang",
  "label": "Rang",
  "type": "select",
  "options": [
    { "value": "recrue", "label": "Recrue" },
    { "value": "veteran", "label": "Vétéran" }
  ],
  "default": "recrue"
}
```

Les options peuvent aussi être des scalaires simples (`"options": ["d6", "d8"]`), auquel cas la valeur et le libellé sont identiques. Les valeurs `string`, `number` et `boolean` sont acceptées, sans conversion implicite.

## Types d'éléments

| Type | Valeur dans `values` | Propriétés principales |
| --- | --- | --- |
| `text` | string | `default`, `required`, `maxLength`, `placeholder` |
| `longtext` | string | idem, zone de texte multiligne |
| `number` | number | `default`, `min`, `max`, `integer` |
| `select` | string, number ou boolean | `options`, `default` |
| `boolean` | boolean | `default` |
| `computed` | non stockée | `formula`, affichage en lecture seule |
| `resource` | `{ "current": number }` | `min`, `max`, `starts`, `default` |
| `table` | tableau d'objets | `columns`, `minRows`, `maxRows`, `default` |

Toutes les colonnes de table acceptent `text`, `longtext`, `number`, `select` et `boolean`.

### Ressources et calculs

`max` est soit un nombre, soit `{ "formula": "..." }`. `starts` vaut `full` ou `empty` ; une `default` numérique peut fixer une valeur initiale explicite. Le courant est automatiquement borné entre `min` et le maximum calculé.

Les formules acceptent les opérateurs `+`, `-`, `*`, `/`, `%`, les parenthèses et les fonctions `floor`, `ceil`, `round`, `abs`, `min`, `max` et `clamp`. Elles sont analysées sans `eval`.

```json
{ "id": "defense", "label": "Défense", "type": "computed", "formula": "dex + bonus_def" },
{ "id": "pv", "label": "PV", "type": "resource", "max": { "formula": "niveau + 5 * pui + bonus_pv" }, "starts": "full" },
{ "id": "crise", "label": "Seuil de crise", "type": "computed", "formula": "floor(pv.max / 2)" }
```

Pour une ressource, `pv` et `pv.current` désignent le courant ; `pv.max` et `pv.maximum` désignent le maximum. Les références circulaires et les références non numériques sont refusées.

### Jets liés à la fiche

Un élément peut avoir un `roll`, et le template peut déclarer des `actions` globales :

```json
"actions": [
  { "id": "test", "label": "Test DEX + INT", "expression": "1d{dex} + 1d{intu}" },
  { "id": "initiative", "label": "Initiative", "expression": "2d6 + {init_mod}" }
]
```

Les références entre accolades sont résolues au moment du clic, y compris avec les modifications pas encore enregistrées. Avec `dex: 8` et `intu: 10`, le premier jet devient `1d8 + 1d10`.

## Champs réservés au MJ

`gmOnly: true` peut être posé sur une section, un élément ou une action. Le serveur retire ces éléments et leurs valeurs des projections destinées aux joueurs ; un joueur ne peut pas les modifier via l'API ou le WebSocket. Une formule ou un jet public ne peut pas référencer un champ réservé au MJ.

## Lecture, édition et propriétaire

Chaque fiche s'ouvre en **mode lecture**. Le joueur associé et l'administrateur peuvent :

- modifier les ressources avec les boutons **− / +**, sauvegardés immédiatement sans envoyer les autres champs ;
- cliquer sur **Éditer** dans l’en-tête de la fiche pour passer en mode édition, puis enregistrer ou annuler.

Un joueur non associé voit la fiche en lecture seule, sans contrôles de modification. Le serveur applique la même règle à REST et WebSocket : seul `ownerId` correspondant au compte courant, ou un administrateur, peut modifier la fiche.

À la création, un joueur est associé automatiquement à son personnage. Une fiche créée par l'admin démarre **Non associée**. L'admin utilise le sélecteur **Joueur associé** dans la fiche pour l'attribuer, le réattribuer ou le dissocier. La liste contient **tous les membres de la campagne, connectés ou non** : elle ne dépend ni des sessions ni des présences WebSocket. Le joueur retenu pourra modifier la fiche dès sa prochaine connexion. Les anciennes fiches sans `ownerId` doivent être associées par l'admin pour être modifiables par un joueur.

## Fiche dans une fenêtre ou un second écran

En mode lecture, le bouton **Détacher** ouvre `/campaign/:roomId/characters/:characterId` dans une fenêtre redimensionnable que l'on peut déplacer sur un autre écran. La fenêtre porte un nom stable : cliquer à nouveau sur **Détacher** la récupère au premier plan au lieu d'en ouvrir une seconde. **Ctrl/Cmd+clic** (ou le clic milieu) laisse le navigateur ouvrir la même URL dans un onglet.

La vue détachée utilise la session same-origin existante, sans jeton dans l'URL, et possède sa propre connexion WebSocket. Les sauvegardes, ressources, jets 3D, associations et changements de droits restent synchronisés avec la table ; un changement de scène ne ferme pas la fiche. Les projections `gmOnly` et les interdictions du serveur restent identiques. Le bouton est masqué pendant une édition ou une sauvegarde pour ne pas ouvrir une copie avec des valeurs non enregistrées.

## Import et utilisation

1. L'administrateur importe le JSON dans **Administration → Templates de personnages**. Le serveur valide la structure, les options, les valeurs par défaut, les formules et les références.
2. Dans **Administration → Campagnes**, cliquer sur **Templates** pour la campagne concernée et cocher les templates autorisés. Un template importé mais non associé n'apparaît pas dans la campagne.
3. Dans la campagne, ouvrir **Personnages → Nouveau personnage**, choisir précisément l'un des templates associés et saisir le nom. La liste est rechargée à chaque ouverture de la modale.
4. La fiche dynamique est alors modifiable et synchronisée avec les autres membres de la campagne. Retirer une association ou supprimer un template n'affecte pas les fiches déjà créées.

Routes ajoutées :

- `PUT /api/admin/campaigns/:campaignId/templates` : `{ "templateIds": ["..."] }` pour remplacer les associations d'une campagne (administrateur) ;
- `GET /api/rooms/:roomId/character-templates` : templates associés accessibles aux membres de la campagne ;
- `POST /api/rooms/:roomId/characters` : `{ "templateId": "...", "name": "..." }`, avec un template obligatoirement associé ; le joueur créateur devient `ownerId` ;
- `GET /api/rooms/:roomId/members` : membres associables aux personnages (administrateur) ;
- `PATCH /api/rooms/:roomId/characters/:characterId/owner` : `{ "ownerId": "..." }` ou `{ "ownerId": null }` pour associer ou dissocier (administrateur) ;
- `PATCH /api/rooms/:roomId/characters/:characterId` : notamment `{ "values": { "dex": 10 } }`, réservé au propriétaire ou à l'administrateur.

Le format v1 se concentre sur les feuilles de personnages. Les presets, bestiaires et conditions de l'exemple initial ne font pas encore partie de ce format.
