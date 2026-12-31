import type { Tool } from './types';

const TOOL_SHORTCUTS: Record<string, Tool> = {
  v: 'select',
  h: 'pan',
  d: 'draw',
  n: 'note',
  t: 'text',
  r: 'shape',
  g: 'gauge',
  c: 'card',
  l: 'link',
};

/** Le focus dans un descendant du viewport compte aussi (bouton d’élément, poignée…). */
export function isBoardFocused(doc: Document | null = typeof document === 'undefined' ? null : document): boolean {
  const active = doc?.activeElement;
  return Boolean(active && typeof active.closest === 'function' && active.closest('.board-viewport'));
}

/** Résout un raccourci d’outil uniquement si le board a le focus et si aucune
 *  combinaison Ctrl/Cmd/Alt ne doit être laissée à une autre action. */
export function getBoardToolShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  doc: Document | null = typeof document === 'undefined' ? null : document,
): Tool | null {
  if (event.ctrlKey || event.metaKey || event.altKey || !isBoardFocused(doc)) return null;
  const key = event.key.toLowerCase();
  return Object.prototype.hasOwnProperty.call(TOOL_SHORTCUTS, key) ? TOOL_SHORTCUTS[key] : null;
}
