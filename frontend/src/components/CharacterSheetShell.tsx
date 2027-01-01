import type { ReactNode } from 'react';
import type { CharacterSheetVariant } from './characterSheetShared';
import { ModalShell } from './ModalShell';

interface CharacterSheetShellProps {
  title: string;
  titleContent?: ReactNode;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  headerActions?: ReactNode;
  variant?: CharacterSheetVariant;
}

/**
 * Enveloppe commune aux fiches : modale dans la vue détachée, simple contenu
 * dans le panel flottant de la table. Le panel externe porte déjà le titre, le
 * déplacement et la croix de fermeture ; il ne faut donc pas recréer de backdrop ici.
 */
export default function CharacterSheetShell({ variant = 'modal', ...props }: CharacterSheetShellProps) {
  if (variant === 'modal') return <ModalShell {...props} />;

  const { title, titleContent, eyebrow, children, headerActions } = props;
  return <section className="character-sheet-panel" aria-label={title}>
    <header className="character-sheet-panel-header">
      <div className="character-sheet-panel-heading">
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        {titleContent}
      </div>
      {headerActions && <div className="character-sheet-panel-actions">{headerActions}</div>}
    </header>
    <div className="character-sheet-panel-body">{children}</div>
  </section>;
}
