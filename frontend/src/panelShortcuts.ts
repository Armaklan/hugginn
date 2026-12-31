import type { PanelId } from './panelLayout';

export interface PanelShortcut {
  panel: PanelId;
  key: string;
  label: string;
  /** Réservé au MJ (admin) : masqué du rail et de la recherche pour les joueurs. */
  adminOnly?: boolean;
}

export const PANEL_SHORTCUTS: PanelShortcut[] = [
  { panel: 'chat', key: 'F1', label: 'Chat' },
  { panel: 'dice', key: 'F2', label: 'Tour à dés' },
  { panel: 'characters', key: 'F3', label: 'Personnages' },
  { panel: 'journal', key: 'F4', label: 'Journal' },
  { panel: 'scenes', key: 'F5', label: 'Scène' },
  { panel: 'players', key: 'F6', label: 'Joueurs' },
  { panel: 'music', key: 'F7', label: 'Musique' },
  { panel: 'macro', key: 'F8', label: 'Macro', adminOnly: true },
];

export function panelForShortcut(key: string): PanelId | null {
  const normalized = key.trim().toUpperCase();
  return PANEL_SHORTCUTS.find((entry) => entry.key === normalized)?.panel ?? null;
}

export function shortcutForPanel(panel: PanelId): string {
  return PANEL_SHORTCUTS.find((entry) => entry.panel === panel)?.key ?? '';
}

/** Raccourcis visibles pour ce rôle : les panels adminOnly sont reservés au MJ. */
export function visiblePanelShortcuts(isAdmin: boolean): PanelShortcut[] {
  return PANEL_SHORTCUTS.filter((entry) => !entry.adminOnly || isAdmin);
}

/** Un panel sans raccourci (ex. Carte) reste ouvrable par tous ; un panel
 *  adminOnly ne s'ouvre que pour le MJ, quelle que soit la porte d'entrée. */
export function isPanelAllowed(panel: PanelId, isAdmin: boolean): boolean {
  const entry = PANEL_SHORTCUTS.find((candidate) => candidate.panel === panel);
  return !entry?.adminOnly || isAdmin;
}
