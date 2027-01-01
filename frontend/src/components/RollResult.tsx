import type { ReactNode } from 'react';
import type { DiceRoll } from '../types';
import { rollDetail } from '../rollDetail';
import RollFlags from './RollFlags';

/**
 * Présentation d'un jet, identique partout où il est affiché : « dernier jet »
 * du panel Dés, lignes d'historique et de jets récents, snackbar de la saisie
 * rapide. Le résultat s'affiche en gros à gauche (or), puis la formule, le
 * détail complet et les badges de drapeaux empilés à droite. Réutilise les
 * styles « last-roll-result » pour garantir le même rendu partout.
 * `header` s'affiche au-dessus de la formule (ex. l'auteur dans la snackbar),
 * `trailing` après le bloc (ex. l'icône du « dernier jet »).
 */
export default function RollResult({ roll, header, trailing }: { roll: DiceRoll; header?: ReactNode; trailing?: ReactNode }) {
  return <div className="last-roll-result">
    <strong>{roll.total}</strong>
    <div>
      {header}
      <span>{roll.formula}</span>
      <small>{rollDetail(roll)}</small>
      <RollFlags flags={roll.flags} />
    </div>
    {trailing}
  </div>;
}
