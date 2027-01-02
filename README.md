# Hugginn

Hugginn est une table de jeu de rôle collaborative en temps réel, en français.

## Objectif du projet

- Avoir une table virtuelle centrée sur un **tableau blanc collaboratif**, et non sur une battlemap.
- Favoriser une **préparation rapide** et l’**improvisation**, plutôt qu’une longue préparation en amont des parties.
- Fournir des outils **faciles à utiliser**, même si cela implique moins d’automatisme que dans les projets concurrents.

L’architecture technique et les invariants métier sont décrits dans [Architecture.md](./Architecture.md). Les guides sont également accessibles directement dans l’application, à partir de **`/docs`** :

- [Feuilles de personnage](./docs/character-sheets.md) ;
- [Macros](./docs/macros.md) ;
- [API](./docs/api.md) ;
- [Systèmes de dés](./docs/dice-systems.md).

## Comment installer

### Prérequis

- Node.js **20.19 ou supérieur** ;
- npm.

### Démarrage local

```bash
npm install
npm run dev
```

- Application : <http://localhost:5173>
- API : <http://localhost:3001/api/health>
- Documentation de l’application : <http://localhost:5173/docs>
- Spécification OpenAPI : <http://localhost:3001/api/openapi.json>

Au premier démarrage, le compte administrateur utilise `ADMIN_LOGIN` (par défaut `admin`). Son mot de passe est défini par `ADMIN_PASSWORD` ou généré et affiché une seule fois dans les logs du backend. Les données locales sont écrites dans `data/`, qui est ignoré par Git.

### Docker Compose

```bash
docker compose up --build
```

L’application est alors disponible sur <http://localhost:8080>. Les ports sont configurables avec `WEB_PORT` et `API_PORT`. Pour arrêter les services sans supprimer les données :

```bash
docker compose down
```

Ne pas utiliser `docker compose down -v` sans sauvegarde : cette commande supprime aussi le volume `hugginn-data`.

## Comment contribuer

1. Créer une branche et préserver les changements non commités existants.
2. Lire [Architecture.md](./Architecture.md) et les consignes de [AGENTS.md](./AGENTS.md).
3. Modifier ensemble les couches nécessaires : validation et autorisations serveur, persistance, temps réel, client, types, tests et documentation.
4. Exécuter les tests ciblés, puis les vérifications globales :

```bash
npm test
npm run build
```

Les tests utilisent `node:test` et `node:assert/strict`. L’interface et la documentation sont en français ; le frontend est en TypeScript strict et le backend en JavaScript ES modules. Ne jamais committer de secrets, de sessions ou de fichiers de données réels.

Sauf demande explicite, ne pas committer ni pousser les changements. Le projet est distribué sous licence [MIT](./LICENSE).
