export interface SheetTabGroup<T> {
  label: string;
  items: T[];
}

/** Libellé de l'onglet recevant les sections sans `tab` lorsqu'au moins une section en déclare un. */
export const DEFAULT_TAB_LABEL = 'Principal';

/**
 * Regroupe les sections d'une fiche par onglet, dans l'ordre de première apparition.
 * Une section déclare son onglet via `tab` (libellé libre) : les sections portant le
 * même libellé sont réunies. Sans aucun `tab` déclaré, retourne une liste vide et la
 * fiche se rend comme avant, sans barre d'onglets. Sinon, les sections sans `tab`
 * rejoignent l'onglet « Principal » (fusionné avec un onglet explicite du même nom).
 */
export function groupSectionsByTab<T extends { tab?: string }>(sections: T[]): SheetTabGroup<T>[] {
  if (!sections.some((section) => section.tab !== undefined)) return [];
  const groups: SheetTabGroup<T>[] = [];
  const byLabel = new Map<string, SheetTabGroup<T>>();
  for (const section of sections) {
    const label = section.tab ?? DEFAULT_TAB_LABEL;
    let group = byLabel.get(label);
    if (!group) {
      group = { label, items: [] };
      byLabel.set(label, group);
      groups.push(group);
    }
    group.items.push(section);
  }
  return groups;
}
