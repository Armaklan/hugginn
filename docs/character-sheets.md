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

La copie du template dans le personnage fige sa structure de départ. **Supprimer** un template du catalogue ne casse pas les fiches déjà créées : elles conservent leur snapshot. **Modifier** un template migre les fiches qui l'utilisent vers la nouvelle version, à leur prochaine ouverture ou édition (voir « Migration des fiches » ci-dessous). Les anciens personnages à `stats` numériques conservent leur ancienne fiche.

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
- `summary` est facultatif. Il relie les informations utilisées dans la liste des personnages et dans l'en-tête de la fiche :
  - `name`, `subtitle`, `level` et `hitPoints` (qui doit désigner une `resource`) pour la liste des personnages ; à défaut de `hitPoints`, la première ressource de `resources` sert de jauge ;
  - `resources` : liste de 1 à 20 identifiants de `resource` affichés dans une **barre de résumé** en haut de la fiche (avec boutons −5 / − / + / +5 en lecture) **et dans la liste des personnages**, une ligne par ressource : **jauge** (barre + « 45 / 45 PV ») pour les ressources avec maximum, **score texte** (« 7 Jetons ») pour celles sans maximum. Ces éléments, comme celui désigné par `name`, ne sont **pas répétés** dans les grilles de sections : le nom se modifie dans le header de la fiche, les ressources dans la barre.

## Onglets

Une section peut déclarer un **`tab`** : le libellé de l'onglet qui la contient. Les sections portant le même libellé sont regroupées dans le même onglet, dans l'ordre de première apparition dans `sections` :

```json
{
  "id": "identite",
  "title": "Identité",
  "tab": "Principale",
  "columns": 3,
  "elements": [ ... ]
}
```

- **Sans aucun `tab` déclaré**, la fiche se rend comme avant : toutes les sections à la suite, sans barre d'onglets. Les templates existants sont donc inchangés.
- **Dès qu'une section déclare un `tab`**, une barre d'onglets apparaît sous la barre de résumé des ressources (qui reste au-dessus des onglets) et seule la section de l'onglet actif est affichée. Les sections **sans `tab`** rejoignent alors un onglet implicite **« Principal »** (fusionné avec un onglet explicite portant ce nom).
- Le libellé est rogné à la validation (120 caractères maximum, vide refusé) car il sert de clé de regroupement.
- Un onglet dont toutes les sections sont masquées — projection `gmOnly` pour un joueur, ou éléments tous retirés des grilles (nom, ressources du résumé) — n'apparaît pas dans la barre.
- L'onglet actif est mémorisé le temps de l'ouverture de la fiche ; s'il disparaît (projection, migration de template), le premier onglet est affiché.

L'exemple Fabula répartit ses sections en quatre onglets : **Principale** (Identité, Attributs, Bonus, Défenses & initiative), **Capacité** (Classes, Compétences, Arcana et Sorts), **Inventaire** (Armes, Armure, Inventaire) et **Background** (Liens, Notes, Notes MJ).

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

### Options dérivées d'une section (`optionsFrom`)

Un `select` peut dériver ses options des éléments d'une autre section grâce à `optionsFrom`, au lieu de les déclarer explicitement. Chaque élément de la section ciblée devient une option dont la **valeur est l'identifiant de l'élément** et le libellé son `label`. C'est le cas à utiliser pour choisir un attribut dans une liste (ex. les attributs de Fabula) :

```json
{
  "id": "arme_attribut1",
  "label": "Attribut 1",
  "type": "select",
  "optionsFrom": "attributs"
}
```

Avec une section `attributs` contenant `dex`, `intu`, `pui`, `vol`, le joueur voit **DEX (Dextérité), INT (Intuition), …** et la fiche enregistre `"dex"`, `"intu"`, etc. `options` et `optionsFrom` sont mutuellement exclusifs. La résolution a lieu à la validation du template : les options sont figées dans le snapshot de chaque fiche.

Quand la valeur stockée est l'identifiant d'un élément, les formules et les jets **résolvent l'élément visé** : avec `dex: 8`, une formule `favori + 2` où `favori` vaut `"dex"` donne `10`. Fonctionne aussi bien au niveau fiche que dans les colonnes de table.

### Jet de dés par ligne de table

Une `table` peut déclarer un `roll` objet qui affiche un bouton de jet en fin de chaque ligne :

```json
{
  "id": "armes",
  "label": "Armes",
  "type": "table",
  "roll": { "label": "Attaque", "expression": "1d{arme_attribut1} + 1d{arme_attribut2}" },
  "columns": [
    { "id": "arme_nom", "label": "Nom", "type": "text" },
    { "id": "arme_attribut1", "label": "Attribut 1", "type": "select", "optionsFrom": "attributs" },
    { "id": "arme_attribut2", "label": "Attribut 2", "type": "select", "optionsFrom": "attributs" },
    { "id": "arme_degats", "label": "Dégâts", "type": "text" }
  ]
}
```

Les références `{colonne}` dans l'expression lisent la **valeur de la ligne** : pour un select à `optionsFrom`, la valeur est l'identifiant d'un élément, résolu indirectement (ex. `"dex"` → `8`, d'où `1d8`). Les colonnes numériques sont utilisées directement. Les autres références (`{element}`, `{resource.max}`) sont résolues au niveau de la fiche, comme pour les jets classiques. Le bouton est visible en lecture comme en édition et utilise les valeurs en cours de saisie.

### Colonnes de détail pliables

Une colonne de table peut déclarer **`detail: true`**. Elle est alors retirée de la ligne principale et affichée dans une zone de détail que le bouton flèche de la ligne permet de déplier ou replier. Les autres colonnes, comme le nom d’une compétence, restent visibles. Chaque ligne se déplie indépendamment, en lecture comme en édition ; les valeurs des colonnes de détail sont conservées et sauvegardées même lorsque la zone est repliée.

```json
{
  "id": "competences",
  "label": "Compétences",
  "type": "table",
  "maxRows": 30,
  "columns": [
    { "id": "competence_nom", "label": "Nom", "type": "text" },
    { "id": "competence_niveau", "label": "Niveau", "type": "number", "min": 0, "max": 10, "integer": true, "default": 1 },
    { "id": "competence_detail", "label": "Détail de la compétence", "type": "longtext", "detail": true }
  ]
}
```

`detail` est un booléen réservé aux colonnes de table. Il peut être combiné avec les types `text`, `longtext`, `number`, `select` et `boolean`. Le template Fabula fournit une section **Compétences** utilisant ce mécanisme : le nom et le niveau restent visibles dans la ligne principale, seule la description se déplie. La section **Arcana et Sorts** fonctionne de la même façon (nom et PM visibles, description dépliable).

## Types d'éléments

| Type | Valeur dans `values` | Propriétés principales |
| --- | --- | --- |
| `text` | string | `default`, `required`, `maxLength`, `placeholder` |
| `longtext` | string (Markdown) | idem, éditeur rich text Crepe/Milkdown |
| `number` | number | `default`, `min`, `max`, `integer` |
| `select` | string, number ou boolean | `options`, `default` |
| `boolean` | boolean | `default` |
| `computed` | non stockée | `formula`, affichage en lecture seule |
| `resource` | `{ "current": number }` | `min`, `max` (optionnel), `starts`, `default` |
| `table` | tableau d'objets | `columns`, `minRows`, `maxRows`, `default`, `roll` (objet `{ label, expression }`) |

Toutes les colonnes de table acceptent `text`, `longtext`, `number`, `select` et `boolean`. Les colonnes `select` acceptent aussi `optionsFrom`.

Les `longtext` utilisent le même éditeur riche **Crepe/Milkdown** que le journal. Leur contenu est stocké sous forme de **Markdown** dans `values` ; les anciens textes simples restent compatibles. Le mode lecture affiche le rendu formaté en lecture seule. Ces champs ne sont pas collaboratifs en direct : leurs modifications sont enregistrées avec la fiche. `maxLength` limite la longueur du source Markdown.

### Ressources et calculs

`max` est soit un nombre, soit `{ "formula": "..." }`. `starts` vaut `full` ou `empty` ; une `default` numérique peut fixer une valeur initiale explicite. Le courant est automatiquement borné entre `min` et le maximum calculé.

**Ressource sans maximum** : en omettant `max` (ou en le mettant à `null`), la ressource devient un simple **score** — pour des jetons, points d'action ou équivalent. Elle s'affiche sans jauge ni « / max » dans la fiche, la barre de résumé et la liste des personnages, et les boutons **+ / +5** ne sont plus plafonnés (seul `min` borne le score). Dans ce cas `starts` vaut `empty` par défaut, et `starts: "full"` est refusé (il nécessite un maximum). Référencer `{id}.max` dans une formule ou un jet sur une ressource sans maximum produit une erreur explicite.

**Couleur de jauge** : chaque ressource peut définir `"color": "#rrggbb"` (ou `#rgb`). À défaut, une couleur est **affectée automatiquement** dans l'ordre du schéma depuis une palette de 10 couleurs distinctes, en **évitant les couleurs déjà choisies** dans le template — les jauges de la liste des personnages (à largeur identique, valeurs en 10 px) et les barres de la fiche sont ainsi différenciables. Seules les ressources acceptent `color`.

```json
{ "id": "jetons", "label": "Jetons", "type": "resource" },
{ "id": "pv", "label": "Points de Vie (PV)", "type": "resource", "max": { "formula": "niveau + 5 * pui" }, "starts": "full", "color": "#d47b6d" },
{ "id": "pm", "label": "Points de Magie (PM)", "type": "resource", "max": 30, "color": "#5b8dd9" }
```

Les formules acceptent les opérateurs `+`, `-`, `*`, `/`, `%`, les parenthèses et les fonctions `floor`, `ceil`, `round`, `abs`, `min`, `max` et `clamp`. Elles sont analysées sans `eval`.

```json
{ "id": "defense", "label": "Défense", "type": "computed", "formula": "dex + bonus_def" },
{ "id": "pv", "label": "PV", "type": "resource", "max": { "formula": "niveau + 5 * pui + bonus_pv" }, "starts": "full" },
{ "id": "crise", "label": "Seuil de crise", "type": "computed", "formula": "floor(pv.max / 2)" }
```

Pour une ressource, `pv` et `pv.current` désignent le courant ; `pv.max` et `pv.maximum` désignent le maximum. Les références circulaires et les références non numériques sont refusées.

### Comparaisons, conditions et agrégats de table

Les formules acceptent aussi les **comparaisons** `==`, `!=`, `<`, `<=`, `>`, `>=` (elles valent 1 ou 0) et la fonction **`if(condition, siVrai, siFaux)`** pour des calculs conditionnels :

```json
{ "id": "defense", "label": "Défense", "type": "computed", "formula": "if(dex >= 10, dex + bonus_def, dex)" }
```

Trois **fonctions d'agrégation** permettent de lire les lignes d'une **table** depuis une formule de fiche (élément `computed` ou maximum de ressource). Leurs arguments sont des références `table.colonne` :

- `tableCountIf(table.colonneFiltre)` : nombre de lignes dont la colonne de filtre est **vraie** (booléen `true` ou nombre non nul) ;
- `tableSumIf(table.colonneValeur, table.colonneFiltre)` : somme de la colonne de valeur sur les lignes retenues (0 si aucune) ;
- `tableMaxIf(table.colonneValeur, table.colonneFiltre)` : maximum de la colonne de valeur sur les lignes retenues (0 si aucune).

La colonne de filtre doit être `boolean` ou `number` ; la colonne de valeur doit être numérique (`number`, `boolean`, ou `select` à valeurs numériques). Un `select` à `optionsFrom` résout **l'élément visé** : si la cellule contient `"dex"` et que `dex` vaut 8 (un d8), la valeur lue est 8 — c'est-à-dire la **valeur max du dé** (le nombre de faces). Les modificateurs des **états actifs** s'appliquent à cette résolution.

Exemple — la fiche Fabula calcule ses défenses via l'armure cochée « Équipée » (sinon repli sur les attributs) :

```json
{ "id": "defense", "label": "Défense", "type": "computed",
  "formula": "if(tableCountIf(armures.armure_equipee) > 0, tableMaxIf(armures.armure_def_attr, armures.armure_equipee) + tableSumIf(armures.armure_def_bonus, armures.armure_equipee) + bonus_def, dex + bonus_def)" }
```

Avec une seule armure équipée, `tableMaxIf` lit le dé de son attribut et `tableSumIf` son bonus ; si plusieurs lignes sont cochées, le plus grand dé est retenu et les bonus/malus se cumulent. Les agrégats sont validés à l'import du template (table et colonne existantes, types compatibles, nombre d'arguments).

### Jets liés à la fiche

Un élément peut avoir un `roll`, et le template peut déclarer des `actions` globales :

```json
"actions": [
  { "id": "initiative", "label": "Initiative", "expression": "1d{dex} + 1d{intu} + {init_mod} + {init_armure}" }
]
```

Les références entre accolades sont résolues au moment du clic, y compris avec les modifications pas encore enregistrées. Avec `dex: 8` et `intu: 10`, le jet d'initiative devient `1d8 + 1d10 + ...`. L'exemple Fabula utilise un élément `computed` (`init_armure`) qui agrège le malus d'initiative de l'armure équipée via `tableSumIf` (voir « Comparaisons, conditions et agrégats de table »). Les boutons d'actions sont affichés **dans l'en-tête de la fiche, à droite de l'avatar et du récapitulatif**, au-dessus des onglets.

Les formules de jets acceptent aussi la **conservation** et le **comptage de dés** : `3d10g1` conserve le meilleur dé, `3d10l2` conserve les 2 moins bons, `3d10>7` compte les dés strictement supérieurs à 7 et `3d10<6` ceux strictement inférieurs à 6. Les suffixes `g`/`l` somment les dés conservés ; `>`/`<` donnent un nombre de réussites. Les résultats bruts restent disponibles dans `results` et `groups[].results` pour le détail et l’animation 3D, tandis que `groups[].keptResults`, `groups[].matchedResults` et `groups[].total` décrivent le calcul. Un réservoir de 0 dé est refusé.

L’exemple [`examples/lames-cruelles-sang-vertueux.json`](../examples/lames-cruelles-sang-vertueux.json) utilise `{rang}d10g1` sur les arts et compétences, un jet d’arme basé sur l’art martial choisi, une action `2d10l1` pour un réservoir RBRB réduit à zéro et une action paramétrée pour saisir un réservoir modifié.

### Actions paramétrées (modale intermédiaire)

Une action peut déclarer des **`params`** : au clic, une modale demande leur saisie avant de lancer le jet, au lieu de rouler immédiatement. Les paramètres acceptent les types `text`, `number`, `select` et `boolean` (un `select` accepte `options` ou `optionsFrom`, comme les colonnes de table) :

```json
{
  "id": "test_attribut",
  "label": "Test d'attribut",
  "expression": "1d{attr1} + 1d{attr2} + {bonus}",
  "params": [
    { "id": "attr1", "label": "Attribut 1", "type": "select", "optionsFrom": "attributs" },
    { "id": "attr2", "label": "Attribut 2", "type": "select", "optionsFrom": "attributs" },
    { "id": "bonus", "label": "Bonus / Malus", "type": "number", "default": 0 }
  ]
}
```

À la validation de la modale, les références `{param}` lisent la valeur saisie : pour un `select` à `optionsFrom`, la valeur est l'identifiant d'un élément de la fiche, **résolu indirectement** (choisir « DEX » avec `dex: 8` donne `1d8`). Les autres références de l'expression sont résolues au niveau de la fiche, et les modificateurs des **états actifs** s'appliquent (voir ci-dessous). Un paramètre masque un élément de même identifiant, comme les colonnes de table. Sans `params`, l'action roule immédiatement comme avant. Le template Fabula fournit l'action **Test d'attribut** sur ce modèle.

## Systèmes de dés déclaratifs (`diceSystems`)

Un template peut déclarer une clé **`diceSystems`** : des systèmes de dés qui **rejoignent automatiquement la campagne** quand le template y est associé (panel Paramètres → « Gérer les templates »), et qui en sont retirés quand l'association est retirée ou que le template est supprimé. Leur mise à jour resynchronise les campagnes concernées. Le MJ peut aussi saisir ses propres systèmes dans le panel Paramètres (« Systèmes de dés ») — en cas de collision d'identifiant, le système manuel puis le premier template associé l'emportent.

Chaque système définit un **jeton** utilisable dans les formules de jets (panel Dés, `/roll`, actions de fiche) :

```json
"diceSystems": [
  {
    "id": "dQin",
    "label": "Qin — Yin/Yang",
    "dice": [
      { "role": "yin",  "count": 1, "sides": 10, "min": 0, "color": "#000000", "label": "Yin" },
      { "role": "yang", "count": 1, "sides": 10, "min": 0, "color": "#ffffff", "label": "Yang" }
    ],
    "result": "abs(yin - yang)",
    "flags": [
      { "id": "critique",   "label": "Réussite critique", "when": "(yin == yang) * (yin > 0)" },
      { "id": "maladresse", "label": "Maladresse",          "when": "(yin == yang) * (yin == 0)" }
    ]
  }
]
```

- **`id`** : le jeton, `d` suivi d'une lettre puis lettres/chiffres/`_`/`-` (ex. `dQin`). Un « d » suivi d'une lettre ne peut pas être une formule classique : il n'y a jamais d'ambiguïté. Le jeton s'utilise seul ou suivi de **modificateurs signés** (`dQin+2`, `dQin-1`, et les expressions de fiches résolues type `dQin+{attribut}+{bonus}` → `dQin+2+0`), ajoutés au résultat. Un jeton inconnu est refusé avec un message explicite.
- **`dice[]`** : 1 à 10 groupes de dés. `role` (identifiant unique) nommera le dé dans les formules ; `count` (1 à 10, défaut 1) ; `sides` (2 à 1000) ; **`min`** : `1` (défaut, faces 1..N) ou **`0` (faces 0..N-1 — le 0 vaut 0 et non 10**, ex. les d10 de Qin ; le résultat 0 s'anime sur la face N avec le libellé « 0 ») ; `color` (`#rrggbb`, facultative) colore les dés 3D du groupe ; `label` (facultatif) s'affiche dans le détail du jet.
- **`result`** : formule donnant le **total** du jet. Les références sont les **rôles** des dés, chacun valant la **somme de ses dés**. Le langage est le parseur arithmétique **sans `eval`** des fiches : `+ - * / %`, parenthèses, comparaisons (`== != < <= > >=`, qui valent 1 ou 0) et fonctions `floor`, `ceil`, `round`, `abs`, `min`, `max`, `clamp`, `if(condition, siVrai, siFaux)`. La **multiplication sert de « et » logique** entre comparaisons (ex. `(yin == yang) * (yin > 0)`).
- **`flags[]`** (facultatif) : drapeaux affichés dans le détail du jet quand leur formule `when` est **non nulle** — critiques, dominance Yin/Yang, etc. `id` unique, `label` libre.

Les dés du système s'animent en 3D à leurs couleurs, et le jet stocké porte `system` (le jeton), des groupes avec `role`/`label`/`color`/`zeroBased`, et `flags` (drapeaux actifs). Hors système, les formules acceptent aussi un suffixe de **couleur imposée** par groupe : `1d10#000000+1d10#ffffff`.

L'exemple complet est [`examples/qin.json`](../examples/qin.json) : une fiche Qin : Les Royaumes Combattants qui couvre le système — les 5 Aspects (Métal, Eau, Terre, Bois, Feu) avec bouton de jet sur chacun, les caractéristiques dérivées calculées (Corps, Esprit, Équilibre, Résistance, Défense passive), le **Souffle vital** et le **Chi** en ressources dont les maxima reproduisent les tables officielles (le Chi étant en plus multipliable via un champ « Multiplicateur Chi » pour représenter simplement l'influence des talents), les Talents et armes en tables avec jet de ligne (`dQin+{aspect}+{niveau}+{malus}`), les blessures en états à malus cumulables, et le système `dQin` (2d10 Yin noir / Yang blanc à faces 0-9, différence absolue, doubles = réussite critique, double 0 = maladresse) avec une action paramétrée `dQin+{aspect}+{talent}+{modificateur}+{malus}`. Un test dédié (`backend/src/qinTemplate.test.js`) vérifie les tables, le multiplicateur et les jets.

## États

Un template peut déclarer des **`states`** : des états qu'on applique ou retire sur un personnage (Ralenti, Empoisonné…). Chaque état possède un nom, une description facultative et des **modificateurs** qui bonus/malusent des éléments de la fiche :

```json
"states": [
  { "id": "ralenti", "label": "Ralenti", "description": "Dextérité diminuée de 2 faces.",
    "modifiers": [{ "target": "dex", "delta": -2 }] },
  { "id": "enrage", "label": "Enragé",
    "modifiers": [{ "target": "dex", "delta": -2 }, { "target": "intu", "delta": -2 }] }
]
```

- `modifiers[].target` désigne un élément **numérique** (`number`, `select` à valeurs numériques ou à `optionsFrom`, `boolean`, `computed`, `resource`) ; `delta` est le modificateur ajouté à sa valeur résolue tant que l'état est actif. Les deltas de plusieurs états actifs **se cumulent**.
- Les états agissent comme un **filtre sur l'évaluation** : les valeurs stockées ne changent jamais. Les formules (`computed`, maximums de ressources), les jets (éléments, actions, lignes de table) et le résumé (liste des personnages) reflètent les modificateurs — retirer l'état rétablit tout. Exemple Fabula : **Affaibli** (`pui -2`) fait passer `pv.max = niveau + 5 * pui + bonus_pv` de 45 à 35.
- Pour une ressource ciblée, le modificateur s'applique à sa valeur **courante** (`pv`, `pv.current`), pas directement à son maximum — mais une formule de maximum qui référence la cible en hérite.
- Dans la fiche, les états actifs apparaissent en **tags en haut de la fiche** (avec le détail de leurs modificateurs), chacun portant une petite **croix** pour le retirer. Un bouton **Ajouter un état**, placé dans l'en-tête à côté d'**Éditer**, ouvre une modale de choix parmi les états pas encore actifs. Ajout et retrait sont **enregistrés aussitôt**, en lecture comme en édition. Les états actifs sont stockés dans `states` sur le personnage (liste d'identifiants), séparément des `values`.
- **Pas de règle de droit spécifique** : toute personne pouvant modifier la fiche (propriétaire ou admin) peut appliquer ou retirer n'importe quel état, y compris ceux posés par le MJ. Les états sont visibles par tous les membres de la campagne ; `gmOnly` n'est pas pris en charge sur les états.
- À la **migration** d'un template, les états actifs qui n'existent plus dans la nouvelle version sont retirés de la fiche.

## Champs réservés au MJ

`gmOnly: true` peut être posé sur une section, un élément ou une action. Le serveur retire ces éléments et leurs valeurs des projections destinées aux joueurs ; un joueur ne peut pas les modifier via l'API ou le WebSocket. Une formule ou un jet public ne peut pas référencer un champ réservé au MJ, et un état ne peut pas cibler un champ réservé au MJ (sa puce révélerait l'existence du champ).

## Lecture, édition et propriétaire

Chaque fiche s'ouvre en **mode lecture**. Dans la table, elle s'affiche dans un **panel flottant déplaçable et redimensionnable**, sans backdrop : le plateau et les autres panels restent utilisables autour. Sa position et sa taille sont conservées localement comme celles du journal. Le joueur associé et l'administrateur peuvent :

- modifier les ressources avec les boutons **−5 / − / + / +5**, sauvegardés immédiatement sans envoyer les autres champs ;
- changer l'**image du personnage** en cliquant dessus ou en y déposant un fichier image (PNG, JPEG, WebP ou GIF, 2 Mo maximum, réduite à 256 px) : sauvegarde immédiate, en lecture comme en édition ;
- appliquer ou retirer un **état** : enregistré aussitôt, en lecture comme en édition ;
- cliquer sur **Éditer** dans l’en-tête de la fiche pour passer en mode édition. En édition, le **nom du personnage se modifie directement dans le header** de la fiche (élément désigné par `summary.name`) et **chaque modification est enregistrée automatiquement** : les saisies texte (y compris rich text) partent après une courte pause (~1 s d'inactivité), les listes déroulantes, cases à cocher et ajouts/suppressions de lignes de table partent aussitôt. Il n'y a **ni bouton « Enregistrer » ni bouton « Annuler »** : le bouton **Terminer** quitte le mode édition en envoyant immédiatement les saisies en attente, et fermer la fiche enregistre également ce qui reste en attente.

Détails de l'enregistrement automatique en édition :

- seuls les **champs modifiés** sont envoyés (patch partiel fusionné par le serveur sur les valeurs actuelles) : modifier un champ n'écrase pas les autres, y compris ceux modifiés simultanément par un autre membre de la table ;
- une **valeur invalide** (champ requis vide, nombre hors bornes…) n'est pas enregistrée et affiche une erreur, sans bloquer l'enregistrement des autres champs ; la corriger permet de l'enregistrer au tour suivant ;
- en cas d'**erreur réseau ou serveur**, la modification reste en attente et est renvoyée à la prochaine saisie, à « Terminer » ou à la fermeture ; l'erreur reste affichée dans la fiche.

Un joueur non associé voit la fiche en lecture seule, sans contrôles de modification. Le serveur applique la même règle à REST et WebSocket : seul `ownerId` correspondant au compte courant, ou un administrateur, peut modifier la fiche.

À la création, un joueur est associé automatiquement à son personnage. Une fiche créée par l'admin démarre **Non associée**. L'admin utilise le bouton **Associer** dans l'en-tête de la fiche (à côté d'**Éditer** et **Détacher**), qui ouvre une modale de choix du joueur, pour l'attribuer, le réattribuer ou le dissocier. La liste contient **tous les membres de la campagne, connectés ou non** : elle ne dépend ni des sessions ni des présences WebSocket. Le joueur retenu pourra modifier la fiche dès sa prochaine connexion. Les anciennes fiches sans `ownerId` doivent être associées par l'admin pour être modifiables par un joueur.

## Fiche dans une fenêtre ou un second écran

En mode lecture, le bouton **Détacher** ouvre `/campaign/:roomId/characters/:characterId` dans une fenêtre redimensionnable que l'on peut déplacer sur un autre écran. La fenêtre porte un nom stable : cliquer à nouveau sur **Détacher** la récupère au premier plan au lieu d'en ouvrir une seconde. **Ctrl/Cmd+clic** (ou le clic milieu) laisse le navigateur ouvrir la même URL dans un onglet.

La vue détachée utilise la session same-origin existante, sans jeton dans l'URL, et possède sa propre connexion WebSocket. Les sauvegardes, ressources, jets 3D, associations et changements de droits restent synchronisés avec la table ; un changement de scène ne ferme pas la fiche. Les projections `gmOnly` et les interdictions du serveur restent identiques. Le bouton est masqué pendant une édition ou une sauvegarde pour ne pas ouvrir une copie avec des valeurs non enregistrées.

## Migration des fiches après mise à jour d'un template

Quand un template du catalogue est modifié (`PUT /api/admin/templates/:templateId`), les fiches créées avec ce template sont **migrées vers la nouvelle version** :

- **à la lecture** : dès qu'une salle est relue (ouverture de la campagne, rechargement, connexion WebSocket), les fiches concernées sont migrées et persistées ;
- **à l'édition** : en tous cas au prochain enregistrement d'une fiche, le patch est validé contre le nouveau schéma.

Règles de migration des valeurs :

- un élément inchangé **conserve sa valeur** si elle reste valide dans le nouveau schéma ;
- une valeur devenue invalide (option de `select` retirée, type changé, hors bornes) **retombe sur le défaut** de l'élément, sans faire échouer le reste de la migration ;
- les cellules des **tables** sont migrées colonne par colonne (une cellule invalide retourne au défaut de sa colonne sans perdre la ligne) ;
- une **ressource** est bornée au nouveau maximum calculé ;
- un élément **retiré** du template voit sa valeur supprimée ; un élément **ajouté** est initialisé à son défaut ;
- les **états actifs** dont l'identifiant n'existe plus dans le nouveau template sont retirés de la fiche ;
- le résumé (nom, niveau, PV) est recalculé et `templateName` est mis à jour.

Un template **supprimé** ou devenu **invalide** ne déclenche aucune migration : les fiches conservent leur snapshot, comme avant. Un template rechargé à l'identique ne déclenche rien non plus (comparaison structurelle des schémas, pas seulement des dates).

Limite connue : si un joueur a une fiche ouverte avec des modifications **non enregistrées** pendant qu'un autre migre le template, son enregistrement peut être refusé (valeurs validées contre l'ancien schéma). Il lui suffit de rouvrir la fiche pour repartir sur la version migrée.

## Import, mise à jour et utilisation

1. L'administrateur importe le JSON dans **Administration → Templates de personnages**. Le serveur valide la structure, les options, les valeurs par défaut, les formules et les références.
2. Pour **modifier un template existant**, cliquer sur l'icône crayon : le schéma est chargé dans le formulaire, modifiable puis réenregistré. Les fiches déjà créées migrent vers la nouvelle version à leur prochaine ouverture ou édition. **Un template devenu invalide reste éditable** : l'éditeur charge le schéma stocké tel quel et affiche l'erreur de validation pour le corriger ; seule la validation à l'enregistrement (import ou mise à jour) est stricte et refuse un schéma invalide. Un template invalide n'est pas proposé dans les campagnes (association et création de fiches).
3. Dans **Administration → Campagnes**, cliquer sur **Templates** pour la campagne concernée et cocher les templates autorisés. Un template importé mais non associé n'apparaît pas dans la campagne.
4. Dans la campagne, ouvrir **Personnages → Nouveau personnage**, choisir précisément l'un des templates associés et saisir le nom. La liste est rechargée à chaque ouverture de la modale.
5. La fiche dynamique est alors modifiable et synchronisée avec les autres membres de la campagne. Retirer une association ou supprimer un template n'affecte pas les fiches déjà créées.

Routes ajoutées :

- `GET /api/admin/templates` : liste des templates importés (administrateur) ;
- `GET /api/admin/templates/:templateId` : template complet avec son schéma validé (administrateur) ;
- `POST /api/admin/templates` : `{ "name": "...", "schema": { ... } }` pour importer un template (administrateur) ;
- `PUT /api/admin/templates/:templateId` : `{ "name": "...", "schema": { ... } }` pour remplacer un template (administrateur) ;
- `DELETE /api/admin/templates/:templateId` : supprimer un template du catalogue (administrateur) ;
- `PUT /api/admin/campaigns/:campaignId/templates` : `{ "templateIds": ["..."] }` pour remplacer les associations d'une campagne (administrateur) ;
- `GET /api/rooms/:roomId/character-templates` : templates associés accessibles aux membres de la campagne ;
- `POST /api/rooms/:roomId/characters` : `{ "templateId": "...", "name": "..." }`, avec un template obligatoirement associé ; le joueur créateur devient `ownerId` ;
- `GET /api/rooms/:roomId/members` : membres associables aux personnages (administrateur) ;
- `PATCH /api/rooms/:roomId/characters/:characterId/owner` : `{ "ownerId": "..." }` ou `{ "ownerId": null }` pour associer ou dissocier (administrateur) ;
- `PATCH /api/rooms/:roomId/characters/:characterId` : notamment `{ "values": { "dex": 10 } }` ou `{ "states": ["ralenti"] }` (états actifs, liste complète validée contre le template), réservé au propriétaire ou à l'administrateur — le droit d'éditer la fiche suffit pour modifier les états, sans règle spécifique.

Le format v1 se concentre sur les feuilles de personnages. Les presets, bestiaires et conditions de l'exemple initial ne font pas encore partie de ce format.
