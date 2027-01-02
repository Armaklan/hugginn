# Systèmes de dés déclaratifs

Les **systèmes de dés** permettent au MJ de définir des jetons réutilisables dans les formules de la campagne. Ils décrivent les dés lancés, leurs couleurs, le calcul du résultat et les drapeaux affichés dans le détail du jet.

Ils se configurent dans **Paramètres → Systèmes de dés**. Un template de feuille de personnage peut également déclarer une clé `diceSystems` : ses systèmes rejoignent la campagne lorsque le template y est associé. Voir le [guide des feuilles de personnage](./character-sheets.md) et l’exemple [Qin](../examples/qin.json).

## Déclaration JSON

La modale **Systèmes de dés** attend un tableau JSON. Voici un système complet avec deux d10 à faces `0` à `9` :

```json
[
  {
    "id": "dQin",
    "label": "Qin — Yin/Yang",
    "dice": [
      { "role": "yin", "count": 1, "sides": 10, "min": 0, "color": "#000000", "label": "Yin" },
      { "role": "yang", "count": 1, "sides": 10, "min": 0, "color": "#ffffff", "label": "Yang" }
    ],
    "result": "abs(yin - yang)",
    "flags": [
      { "id": "critique", "label": "Réussite critique", "when": "(yin == yang) * (yin > 0)" },
      { "id": "maladresse", "label": "Maladresse", "when": "(yin == yang) * (yin == 0)" }
    ]
  }
]
```

Le bouton **Ajouter un système** insère un squelette modifiable. Les systèmes fournis par un template sont affichés en lecture seule dans cette modale : ils se modifient dans le template. À l’enregistrement, le corps est `{ "systems": [...] }` côté API ; une collision entre un système manuel et un système de template est refusée. Lors de la synchronisation des templates, le manuel est conservé et le premier template associé conserve un identifiant dupliqué.

## Champs et limites

### Système

- `id` : jeton commençant par `d` ou `D`, suivi d’une lettre, puis de lettres, chiffres, `_` ou `-` (64 caractères maximum, ex. `dQin`). Les identifiants sont uniques sans tenir compte de la casse.
- `label` : nom affiché ; par défaut, l’`id` est utilisé (80 caractères maximum).
- `dice` : de **1 à 10 groupes** de dés, pour **50 dés maximum au total**.
- `result` : formule calculant le total à partir des rôles de dés (500 caractères maximum).
- `flags` : facultatif, **10 drapeaux maximum**.

Chaque liste déclarée — systèmes manuels ou `diceSystems` d’un template — accepte au maximum **20 systèmes**. Les contributions des templates sont ensuite réconciliées avec les systèmes manuels de la campagne.

### Groupe de dés (`dice[]`)

- `role` : identifiant unique utilisé dans les formules ; il commence par une lettre et peut contenir des lettres, chiffres, `_` et `-`.
- `count` : nombre de dés dans le groupe, de **1 à 10** ; valeur par défaut `1`.
- `sides` : nombre de faces, de **2 à 1000**.
- `min` : `1` par défaut pour des faces `1..N`, ou `0` pour des faces `0..N-1`. Avec `min: 0`, un résultat `0` vaut bien zéro et non dix.
- `color` : facultatif, couleur `#rrggbb` appliquée aux dés 3D ; elle est normalisée en minuscules.
- `label` : facultatif, nom affiché dans le détail du jet (40 caractères maximum).

Dans une formule, la valeur d’un rôle est la **somme de tous les dés de ce groupe**.

### Drapeaux (`flags[]`)

Chaque drapeau possède un `id` unique, un `label` et une formule `when`. Il est affiché lorsque `when` évaluée est **non nulle**. Les identifiants de drapeaux suivent le même format que les rôles.

## Formules sans `eval`

Les champs `result` et `when` utilisent le parseur arithmétique partagé avec les fiches de personnage, sans `eval` ni accès aux objets globaux. Chaque formule contient au maximum **300 symboles**. Les formules acceptent :

- les opérations `+`, `-`, `*`, `/` et `%`, ainsi que les parenthèses ;
- les comparaisons `==`, `!=`, `<`, `<=`, `>` et `>=`, qui valent `1` ou `0` ;
- les fonctions `floor`, `ceil`, `round` et `abs` à un argument, `min` et `max` avec au moins un argument, ainsi que `clamp(valeur, min, max)` et `if(condition, siVrai, siFaux)` à trois arguments.

La multiplication peut servir de **et logique** : `(yin == yang) * (yin > 0)` vaut `1` uniquement lorsque les deux comparaisons sont vraies. Toute référence à un rôle non déclaré est refusée à la validation.

## Utilisation dans un jet

Le jeton s’utilise dans le panel **Dés**, avec `/roll` ou dans une action de fiche :

```text
dQin
dQin+2
dQin-1
dQin+{aspect}+{bonus}
```

Après un identifiant connu, chaque modificateur est un entier signé de **1 à 4 chiffres** ; ils sont additionnés au résultat du système. Les références entre accolades sont résolues depuis la fiche avant le jet. Les dés s’animent avec les couleurs déclarées et les drapeaux actifs apparaissent dans le résultat.

Le jet enregistré contient `formula`, `system` lorsqu’un système est utilisé, `groups`, `results`, `modifier`, `total` et `flags` lorsque des drapeaux sont actifs. Les groupes de système portent notamment `role`, `label`, `color` et `zeroBased`.

Hors système déclaratif, les formules classiques restent disponibles (`2d6+3`, `1d6e`, `3d10g1`, etc.). Un groupe classique peut aussi imposer sa couleur avec un suffixe, par exemple `1d10#000000+1d10#ffffff`.
