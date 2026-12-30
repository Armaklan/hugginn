import type { MouseEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { journalPopoutPath, openJournalPopout } from '../journalPopout';

/** Clic simple : fenêtre déplacable. Ctrl/Cmd+clic : onglet géré par le navigateur. */
export default function JournalPopoutLink({ roomId, noteId, onOpenError }: {
  roomId: string;
  noteId: string;
  onOpenError?: () => void;
}) {
  const href = journalPopoutPath(roomId, noteId);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (!openJournalPopout(roomId, noteId)) onOpenError?.();
  };
  return <a
    className="icon-button tiny journal-popout-link"
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    title="Détacher ce journal dans une fenêtre (Ctrl/Cmd + clic pour un onglet)"
    onClick={open}
    onPointerDown={(event) => event.stopPropagation()}
  ><ExternalLink size={13} /></a>;
}
