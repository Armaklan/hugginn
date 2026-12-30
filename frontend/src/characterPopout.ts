export const CHARACTER_POPUP_FEATURES = 'popup=yes,width=1100,height=900,resizable=yes,scrollbars=yes';

/** URL same-origin : la session existante est réutilisée, sans jeton dans l'URL. */
export function characterPopoutPath(roomId: string, characterId: string): string {
  return `/campaign/${encodeURIComponent(roomId)}/characters/${encodeURIComponent(characterId)}`;
}

/** Un nom stable rouvre la même fenêtre au lieu d'en empiler une à chaque clic. */
export function characterPopoutWindowName(roomId: string, characterId: string): string {
  return `hugginn-character-${roomId}-${characterId}`;
}

export function openCharacterPopout(roomId: string, characterId: string, target: Window = window): boolean {
  const opened = target.open(
    characterPopoutPath(roomId, characterId),
    characterPopoutWindowName(roomId, characterId),
    CHARACTER_POPUP_FEATURES,
  );
  if (!opened) return false;
  // La vue détachée se synchronise par le serveur : elle n'a pas besoin de l'opener.
  opened.opener = null;
  opened.focus();
  return true;
}
