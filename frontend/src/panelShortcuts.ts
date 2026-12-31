import type { PanelId } from './panelLayout';

export interface PanelShortcut {
  panel: PanelId;
  key: string;
  label: string;
}

export const PANEL_SHORTCUTS: PanelShortcut[] = [
  { panel: 'chat', key: 'F1', label: 'Chat' },
  { panel: 'dice', key: 'F2', label: 'Tour à dés' },
  { panel: 'characters', key: 'F3', label: 'Personnages' },
  { panel: 'journal', key: 'F4', label: 'Journal' },
  { panel: 'scenes', key: 'F5', label: 'Scène' },
  { panel: 'players', key: 'F6', label: 'Joueurs' },
  { panel: 'music', key: 'F7', label: 'Musique' },
];

export function panelForShortcut(key: string): PanelId | null {
  const normalized = key.trim().toUpperCase();
  return PANEL_SHORTCUTS.find((entry) => entry.key === normalized)?.panel ?? null;
}

export function shortcutForPanel(panel: PanelId): string {
  return PANEL_SHORTCUTS.find((entry) => entry.panel === panel)?.key ?? '';
}
