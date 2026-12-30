export const JOURNAL_POPUP_FEATURES = 'popup=yes,width=1000,height=820,resizable=yes,scrollbars=yes';

/** URL same-origin : la session existante est réutilisée, sans jeton dans l'URL. */
export function journalPopoutPath(roomId: string, noteId: string): string {
  return `/campaign/${encodeURIComponent(roomId)}/journal/${encodeURIComponent(noteId)}`;
}

/** Un nom stable rouvre la même fenêtre au lieu d'en empiler une à chaque clic. */
export function journalPopoutWindowName(roomId: string, noteId: string): string {
  return `hugginn-journal-${roomId}-${noteId}`;
}

export function openJournalPopout(roomId: string, noteId: string, target: Window = window): boolean {
  const opened = target.open(
    journalPopoutPath(roomId, noteId),
    journalPopoutWindowName(roomId, noteId),
    JOURNAL_POPUP_FEATURES,
  );
  if (!opened) return false;
  // La vue détachée se synchronise par le serveur : elle n'a pas besoin de l'opener.
  opened.opener = null;
  opened.focus();
  return true;
}
