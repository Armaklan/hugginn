/** Disposition personnalisable des panneaux flottants : géométrie pure et
 *  persistance locale, independantes du rendu React pour rester testables. */

export type PanelId = 'chat' | 'dice' | 'characters' | 'character' | 'journal' | 'scenes' | 'players' | 'music' | 'macro' | 'card';

export interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PanelLayoutMap = Partial<Record<PanelId, PanelRect>>;

export const PANEL_MIN_WIDTH = 260;
export const PANEL_MIN_HEIGHT = 220;
export const PANEL_MARGIN = 8;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Contraint un rectangle pour qu'il reste entierement dans le conteneur. */
export function clampPanelRect(rect: PanelRect, containerWidth: number, containerHeight: number): PanelRect {
  const width = clamp(rect.width, PANEL_MIN_WIDTH, Math.max(PANEL_MIN_WIDTH, containerWidth - PANEL_MARGIN * 2));
  const height = clamp(rect.height, PANEL_MIN_HEIGHT, Math.max(PANEL_MIN_HEIGHT, containerHeight - PANEL_MARGIN * 2));
  return {
    width,
    height,
    x: clamp(rect.x, 0, Math.max(0, containerWidth - width)),
    y: clamp(rect.y, 0, Math.max(0, containerHeight - height)),
  };
}

/** Deplace le panneau d'un delta, sans le laisser sortir du conteneur. */
export function movePanelRect(rect: PanelRect, dx: number, dy: number, containerWidth: number, containerHeight: number): PanelRect {
  return clampPanelRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, containerWidth, containerHeight);
}

/** Redimensionne par le coin bas-droit ; la position ne bouge pas et les
 *  dimensions restent dans les limites du conteneur. */
export function resizePanelRect(rect: PanelRect, dx: number, dy: number, containerWidth: number, containerHeight: number): PanelRect {
  const width = clamp(rect.width + dx, PANEL_MIN_WIDTH, Math.max(PANEL_MIN_WIDTH, containerWidth - rect.x - PANEL_MARGIN));
  const height = clamp(rect.height + dy, PANEL_MIN_HEIGHT, Math.max(PANEL_MIN_HEIGHT, containerHeight - rect.y - PANEL_MARGIN));
  return { ...rect, width, height };
}

// --- Persistance locale, par utilisateur -----------------------------------

const storageKey = (userId: string) => `hugginn.panel-layout.v1:${userId}`;

export function loadPanelLayouts(storage: Pick<Storage, 'getItem'>, userId: string): PanelLayoutMap {
  try {
    const raw = storage.getItem(storageKey(userId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as PanelLayoutMap : {};
  } catch {
    return {};
  }
}

export function savePanelLayouts(storage: Pick<Storage, 'setItem'>, userId: string, layouts: PanelLayoutMap): void {
  try {
    storage.setItem(storageKey(userId), JSON.stringify(layouts));
  } catch {
    // Quota atteint ou stockage indisponsible : la disposition reste en mémoire.
  }
}
