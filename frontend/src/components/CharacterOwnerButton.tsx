import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import type { Character, User } from '../types';
import CharacterOwnerSelect from './CharacterOwnerSelect';

/**
 * Bouton d'en-tête ouvrant la modale d'association à un joueur.
 * Échap et un clic sur le fond ferment la modale sans fermer la fiche
 * (capture : la modale parente écoute aussi Échap en bubble).
 */
export default function CharacterOwnerButton({ character, users, loading = false, onAssign }: {
  character: Character;
  users: User[];
  loading?: boolean;
  onAssign: (ownerId: string | null) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [character.id]);
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [open]);
  return <>
    <button type="button" className="secondary-button compact character-owner-button"
      title={character.ownerId ? `Joueur associé : ${character.player} — cliquer pour modifier` : 'Associer à un joueur'}
      onClick={() => setOpen(true)}>
      <UserPlus size={14} />Associer
    </button>
    {open && <div className="owner-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="owner-picker-modal" role="dialog" aria-modal="true" aria-label="Joueur associé">
        <h3>Joueur associé</h3>
        <CharacterOwnerSelect character={character} users={users} loading={loading} onAssign={async (ownerId) => {
          // En cas d'échec, l'erreur remontée par onAssign est affichée par le
          // sélecteur et la modale reste ouverte.
          await onAssign(ownerId);
          setOpen(false);
        }} />
        <div className="action-params-footer">
          <button type="button" className="text-button" onClick={() => setOpen(false)}>Fermer</button>
        </div>
      </section>
    </div>}
  </>;
}
