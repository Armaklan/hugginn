/** Macros JavaScript du MJ : persistance locale par utilisateur, sur le modèle
 *  des layouts de panels et du volume musical. Les macros s'exécutent dans le
 *  navigateur du MJ et passent par les API de la table, validées par le serveur.
 *  Le code d'une macro est le corps d'une fonction async recevant `api`
 *  (voir docs/macros.md). */

export interface MacroDefinition {
  id: string;
  name: string;
  description: string;
  /** Corps de la fonction async exécutée avec `api` en portée. */
  code: string;
  createdAt: string;
  updatedAt: string;
}

const storageKey = (userId: string) => `hugginn.macros.v1:${userId}`;

export function newMacroId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : 'macro-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}

function normalizeMacro(entry: unknown): MacroDefinition | null {
  if (!entry || typeof entry !== 'object') return null;
  const candidate = entry as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || typeof candidate.name !== 'string' || typeof candidate.code !== 'string') return null;
  const now = new Date().toISOString();
  return {
    id: candidate.id,
    name: candidate.name,
    description: typeof candidate.description === 'string' ? candidate.description : '',
    code: candidate.code,
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : now,
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : now,
  };
}

/** null quand aucune sauvegarde n'existe encore : l'appellant sème alors les
 *  macros d'exemple. Une liste vide sauvegardée reste vide (pas de ré-ensemencement). */
export function loadMacros(storage: Pick<Storage, 'getItem'>, userId: string): MacroDefinition[] | null {
  try {
    const raw = storage.getItem(storageKey(userId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMacro)
      .filter((macro): macro is MacroDefinition => macro !== null);
  } catch {
    return [];
  }
}

export function saveMacros(storage: Pick<Storage, 'setItem'>, userId: string, macros: MacroDefinition[]): void {
  try {
    storage.setItem(storageKey(userId), JSON.stringify(macros));
  } catch {
    // Quota atteint ou stockage indisponible : les macros restent en mémoire.
  }
}

/** Macros d'exemple semées au premier lancement du panel. Elles supposent les
 *  champs du template Fabula Ultima (examples/fabula-ultima.json) : la ressource
 *  « fabula » et le nombre « xp ». Elles restent modifiables et supprimables. */
export function exampleMacros(now = new Date().toISOString()): MacroDefinition[] {
  return [
    {
      id: 'macro-exemple-fabula',
      name: 'Attribuer des points Fabula',
      description: 'Demande de sélectionner les personnages, puis donne 1 point Fabula à chacun.',
      code: [
        '// Attribue 1 point Fabula à chaque personnage sélectionné.',
        '// Nécessite une ressource d\'id "fabula" sur les fiches (template Fabula Ultima).',
        'const cibles = await api.selectCharacters({',
        '  title: \'Attribuer des points Fabula\',',
        '  description: \'Cochez les personnages qui reçoivent 1 point Fabula supplémentaire.\',',
        '});',
        'for (const personnage of cibles) {',
        '  await api.addResource(personnage.id, \'fabula\', 1);',
        '}',
        'return cibles.length + \' personnage(s) : +1 point Fabula.\';',
      ].join('\n'),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'macro-exemple-xp',
      name: 'Attribuer de l’XP',
      description: 'Demande de sélectionner les personnages et un nombre de points, puis distribue l’XP.',
      code: [
        '// Attribue des points d\'expérience à chaque personnage sélectionné.',
        '// Nécessite un champ nombre d\'id "xp" sur les fiches (template Fabula Ultima).',
        'const cibles = await api.selectCharacters({',
        '  title: \'Attribuer de l’expérience\',',
        '  description: \'Cochez les personnages qui recevront des points d’XP.\',',
        '});',
        'const points = await api.promptNumber({',
        '  title: \'Points d’expérience\',',
        '  label: \'Nombre de points d’XP à attribuer à chaque personnage\',',
        '  defaultValue: 10,',
        '  min: 0,',
        '});',
        'for (const personnage of cibles) {',
        '  await api.addValue(personnage.id, \'xp\', points);',
        '}',
        'return points + \' XP attribué(s) à \' + cibles.length + \' personnage(s).\';',
      ].join('\n'),
      createdAt: now,
      updatedAt: now,
    },
  ];
}
