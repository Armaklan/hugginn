import type { DiceRoll } from '../types';
import DiceOverlay from './DiceOverlay';

/** Couche racine des animations : elle peut passer au-dessus d'une feuille ouverte. */
export default function DiceThrowLayer({ queue, activeModal, onDone }: {
  queue: DiceRoll[];
  activeModal: string | null;
  onDone: () => void;
}) {
  const roll = queue[0];
  if (!roll) return null;
  return <DiceOverlay key={roll.id} roll={roll} aboveModal={activeModal === 'character'} onDone={onDone} />;
}
