# Macros JavaScript (panel Macro)

Le panel **Macro** est un outil réservé au **MJ** (rôle `admin`). Il permet d'écrire de petits scripts JavaScript qui s'exécutent dans la partie et s'appuient sur une API pour lire l'état de la table, modifier les fiches de personnage, demander des saisies à l'utilisateur ou lancer des actions (dés, chat, notifications).

- **Accès** : bouton du rail, recherche flottante (Ctrl+Espace) ou touche **F8**. Le panel est invisible et inouvrable pour les joueurs.
- **Stockage** : les macros sont sauvegardées **localement dans le navigateur**, par utilisateur (comme la disposition des panels ou le volume musical). Elles ne sont pas partagées entre navigateurs.
- **Exécution** : le code tourne dans le navigateur du MJ, avec les droits de son compte. Chaque modification passe par les mêmes API que l'interface, **validées par le serveur** (permissions, schémas de fiches, bornage des valeurs).
- **Exemples** : deux macros prêtes à l'emploi (« Attribuer des points Fabula » et « Attribuer de l'XP ») sont semées au premier lancement du panel. Elles sont modifiables et supprimables comme les autres.

> **Sécurité** : une macro est du code arbitraire. N'exécutez que des macros que vous avez écrites ou relues. Une boucle infinie fige l'onglet le temps de son exécution.

## Écrire une macro

Le code d'une macro est le **corps d'une fonction `async`** qui reçoit un paramètre `api` :

```js
// Tout le JavaScript standard est disponible (variables, boucles, async/await…).
const cibles = await api.selectCharacters({ title: 'Cibles' });
for (const personnage of cibles) {
  await api.addResource(personnage.id, 'fabula', 1);
}
// Une chaîne retournée s'affiche en notification de fin d'exécution.
return `${cibles.length} personnage(s) : +1 point Fabula.`;
```

- Une **chaîne retournée** par la macro devient une notification de succès.
- **Annuler une modale de saisie** (ou la fermer avec Échap) interrompt immédiatement la macro, sans erreur.
- Une **erreur** (syntaxe, champ inconnu, refus du serveur…) interrompt la macro et s'affiche en notification d'erreur.
- Une seule macro s'exécute à la fois ; une seule modale de saisie peut être ouverte.

## Référence de l'API

### Lecture de la table

| Membre | Description |
| --- | --- |
| `api.user` | Utilisateur courant (le MJ qui exécute la macro) : `id`, `displayName`, `role`… |
| `api.getRoom()` | Copie de l'état courant de la salle (`characters`, `scenes`, `notes`, `messages`, `rolls`…). `null` si la salle n'est pas chargée. |
| `api.getCharacters()` | Copie du tableau des personnages de la campagne. |
| `api.getCharacter(id)` | Copie d'un personnage (`undefined` si absent). |

Les objets retournés sont des **copies** : les modifier ne change pas la table. Pour modifier une fiche, utilisez les fonctions de modification ci-dessous. Les valeurs d'une fiche dynamique sont dans `personnage.values`, indexées par l'identifiant des éléments du template (voir le [guide des feuilles de personnage](./character-sheets.md)) : un champ `number` est un nombre, une `resource` est un objet `{ current: number }`.

### Modification des fiches

| Fonction | Description |
| --- | --- |
| `await api.updateCharacter(id, patch)` | Patch libre d'une fiche (`{ values: { … } }`, `{ status }`, `{ avatar }`…), validé par le serveur. C'est l'échappatoire bas niveau. |
| `await api.setValue(id, champ, valeur)` | Affecte la valeur d'un champ de fiche (`number`, `text`, `select`, `boolean`, `resource`). Pour une ressource, un nombre est converti en `{ current: valeur }`. |
| `await api.addValue(id, champ, delta)` | Ajoute `delta` à un champ **`number`** et retourne la nouvelle valeur. |
| `await api.addResource(id, ressource, delta)` | Ajoute `delta` au courant d'une **`resource`** et retourne le nouveau courant. |

Ces helpers vérifient que le champ existe sur la fiche du personnage et qu'il est du bon type ; sinon ils interrompent la macro avec un message explicite. Les champs `computed` (calculés) et `table` (tableaux) sont refusés : passez par `updateCharacter` pour les tableaux. Les champs `gmOnly` sont modifiables puisque la macro s'exécute avec les droits MJ.

Le serveur reste l'autorité : il **borde les valeurs** aux minimum/maximum du template (une ressource avec maximum ne dépassera pas son max). La valeur retournée par `addValue` / `addResource` est calculée avant ce bornage.

### Saisie utilisateur (modales)

| Fonction | Description |
| --- | --- |
| `await api.selectCharacters({ title, description })` | Modale de **sélection multiple de personnages** (avec filtre). Retourne un tableau de personnages. |
| `await api.promptNumber({ title, label, defaultValue, min, max })` | Modale de **saisie d'un nombre**. Retourne un `number`. |
| `await api.promptText({ title, label, defaultValue, placeholder })` | Modale de **saisie de texte**. Retourne une `string`. |
| `await api.confirm({ title, message, confirmLabel })` | Modale **oui/non**. Retourne `true` ou `false` (fermer la modale répond `false`). |

Tous les paramètres sont optionnels. Pour les modales de saisie, **annuler interrompt la macro** (exception silencieuse) : inutile de tester le retour.

### Actions de table

| Fonction | Description |
| --- | --- |
| `api.notify(message, kind)` | Affiche une notification (`'info'` par défaut, `'success'` ou `'error'`). |
| `api.roll(formule)` | Lance un jet de dés (`'1d20 + 5'`, `'3d10g1'`, `'3d10>7'`…), avec la même animation 3D que le panel Dés. |
| `api.sendChat(texte)` | Envoie un message dans le chat de la campagne. |
| `api.log(...args)` | Écrit dans la console du navigateur (préfixe `[Macro]`). |

`roll` et `sendChat` réutilisent les actions des panels : mêmes permissions, replis HTTP et notifications. Les jetons déclaratifs et leurs modificateurs sont décrits dans le [guide des systèmes de dés](./dice-systems.md).

## Exemples complets

### Attribuer des points Fabula

Demande de sélectionner les personnages, puis donne 1 point Fabula à chacun (ressource `fabula` du template [Fabula Ultima](../examples/fabula-ultima.json)) :

```js
const cibles = await api.selectCharacters({
  title: 'Attribuer des points Fabula',
  description: 'Cochez les personnages qui reçoivent 1 point Fabula supplémentaire.',
});
for (const personnage of cibles) {
  await api.addResource(personnage.id, 'fabula', 1);
}
return cibles.length + ' personnage(s) : +1 point Fabula.';
```

### Attribuer de l'XP

Demande de sélectionner les personnages **puis** un nombre de points, et distribue l'XP (champ `xp` du template Fabula Ultima) :

```js
const cibles = await api.selectCharacters({
  title: 'Attribuer de l’expérience',
  description: 'Cochez les personnages qui recevront des points d’XP.',
});
const points = await api.promptNumber({
  title: 'Points d’expérience',
  label: 'Nombre de points d’XP à attribuer à chaque personnage',
  defaultValue: 10,
  min: 0,
});
for (const personnage of cibles) {
  await api.addValue(personnage.id, 'xp', points);
}
return points + ' XP attribué(s) à ' + cibles.length + ' personnage(s).';
```

### Autres idées

```js
// Soigner toute la compagnie de 5 PV (ressource "pv") :
const cibles = await api.selectCharacters({ title: 'Soigner qui ?' });
for (const c of cibles) await api.addResource(c.id, 'pv', 5);

// Announcement au chat + jet de dés :
api.sendChat('Le MJ lance les dés d’initiative !');
api.roll('1d20 + 2');

// Réinitialiser les points Fabula de tout le monde, après confirmation :
if (await api.confirm({ message: 'Remettre les points Fabula à 0 pour tous ?' })) {
  for (const c of api.getCharacters()) await api.setValue(c.id, 'fabula', 0);
  return 'Points Fabula réinitialisés.';
}
```
