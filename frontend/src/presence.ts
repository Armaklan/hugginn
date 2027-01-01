import type { Presence } from './types';

/** Les comptes authentifiés sont uniques ; les outils anonymes restent par connexion. */
export function presenceAccountKey(player: Pick<Presence, 'id' | 'userId'>): string {
  return player.userId ? `user:${player.userId}` : `connection:${player.id}`;
}

/**
 * Une ligne par compte dans le panel Paramètres. La présence brute reste ailleurs
 * par connexion pour conserver les curseurs et les canaux WebSocket distincts.
 * La connexion courante est préférée pour identifier correctement « (vous) ».
 */
export function deduplicatePresence(presence: Presence[], self: Presence | null): Presence[] {
  const unique = new Map<string, Presence>();
  for (const player of presence) {
    const key = presenceAccountKey(player);
    const existing = unique.get(key);
    if (!existing || player.id === self?.id) unique.set(key, player);
  }
  return [...unique.values()];
}
