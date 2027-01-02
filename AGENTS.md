# AGENTS.md — Hugginn

Instructions de contexte pour les agents qui interviennent sur ce dépôt. Lire ce fichier avec [README.md](./README.md) et [Architecture.md](./Architecture.md) avant toute modification significative.

## Architecture

Les objectifs produit, la stack, la carte du code et les invariants métier et de sécurité sont documentés dans **[Architecture.md](./Architecture.md)**. Ces consignes architecturales s’appliquent à tout le dépôt.

## 1. Commandes à connaître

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

## 2. Conventions de contribution

- Conserver le style existant : modules ES, guillemets simples, points-virgules, indentation de deux espaces, composants React fonctionnels et hooks.
- Frontend en TypeScript strict ; backend en JavaScript avec JSDoc ou commentaires uniquement lorsque cela apporte du contexte.
- Interface, messages utilisateur et documentation en français ; identifiants de code dans le style déjà utilisé.
- Tests avec `node:test` et `node:assert/strict`, colocalisés : `backend/src/*.test.js` et `frontend/src/*.test.mjs`.
- Extraire la logique métier pure lorsque c’est utile et couvrir les cas limites, les permissions et les migrations, pas seulement le cas nominal.
- Éviter les dépendances ou changements d’architecture inutiles. Ne pas introduire de framework de routage, de base de données ou de bundler sans besoin explicite.
- **Piège CSS des modales** : la classe `.modal` de base (views.css) n’a **aucun padding** — chaque modale l’ajoute via sa classe dédiée (`.admin-members-modal{padding:24px}`, `.note-visibility-modal{padding:22px 24px}`) ou via un wrapper de corps paddé (`.scene-form-body`, `.element-edit-body`, `.dice-systems-body`…). Toute nouvelle modale doit définir son padding, sinon son contenu est collé aux bords.
- Mettre à jour `README.md`, `Architecture.md`, les guides de `docs/`, les exemples ou la spécification OpenAPI lorsque le comportement public change.

## 3. Déroulement attendu d’une tâche

1. Vérifier `git status`, lire les éventuels `AGENTS.md` plus proches des fichiers et identifier les tests existants.
2. Lire le code et la documentation du domaine avant de modifier ; préserver le travail non commité et les comportements non concernés.
3. Traiter ensemble les couches nécessaires : validation/autorisation serveur, persistance ou projection, événements temps réel, client, types et tests.
4. Exécuter d’abord les tests ciblés, puis `npm test` et `npm run build`. Pour une modification visible, vérifier aussi le parcours utilisateur avec `npm run dev` lorsque l’environnement le permet.
5. Ne pas affirmer qu’une vérification a réussi si elle n’a pas été exécutée. Signaler explicitement les tests ou contrôles manuels impossibles.
6. Sauf demande explicite, ne pas committer, ne pas pousser, ne pas réinitialiser l’historique et ne pas toucher aux données réelles ni aux services partagés.
