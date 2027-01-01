import type { DiceRollFlag } from '../types';
import { rollFlagClassName } from '../rollFlags';

/**
 * Badges des drapeaux actifs d'un jet (critiques, dominance Yin/Yang…), affichés
 * partout où le jet est présenté : « dernier jet », lignes d'historique et de
 * jets récents du panel Dés, snackbar de la saisie rapide. La teinte est
 * cosmétique et déduite de l'identifiant (voir rollFlagTone) : réussite
 * critique en or, échec / maladresse en rouge, les autres en accent neutre.
 */
export default function RollFlags({ flags }: { flags?: DiceRollFlag[] }) {
  if (!flags?.length) return null;
  return <span className="roll-flags">{flags.map((flag) => (
    <span key={flag.id} className={rollFlagClassName(flag)}>{flag.label}</span>
  ))}</span>;
}
