import type { MouseEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { characterPopoutPath, openCharacterPopout } from '../characterPopout';

/** Clic simple : fenêtre déplacable. Ctrl/Cmd+clic : onglet géré par le navigateur. */
export default function CharacterPopoutLink({ roomId, characterId, onOpenError }: {
  roomId: string;
  characterId: string;
  onOpenError?: () => void;
}) {
  const href = characterPopoutPath(roomId, characterId);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!openCharacterPopout(roomId, characterId)) onOpenError?.();
  };
  return <a
    className="secondary-button compact character-popout-link"
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    title="Ouvrir dans une fenêtre détachable (Ctrl/Cmd + clic pour un onglet)"
    onClick={open}
  ><ExternalLink size={14} /><span>Détacher</span></a>;
}
