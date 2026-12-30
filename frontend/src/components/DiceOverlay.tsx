import { useEffect, useRef } from 'react';
import type { DiceRoll } from '../types';
import type { ThrowHandle } from '../dice3d/throwDice';

/**
 * Overlay transparent au-dessus de la scène : fait rouler les dés 3D du jet.
 * Le moteur three.js est chargé à la demande (premier jet) pour ne pas alourdir
 * le bundle initial. Le composant ne capture aucun événement (pointer-events: none)
 * et se démonte de lui-même via onDone à la fin de l'animation.
 */
export default function DiceOverlay({ roll, onDone, aboveModal = false }: { roll: DiceRoll; onDone: () => void; aboveModal?: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let handle: ThrowHandle | null = null;
    let fallbackTimer: number | undefined;
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fallback = () => { fallbackTimer = window.setTimeout(() => onDoneRef.current(), 600); };
    import('../dice3d/throwDice').then(({ throwDice }) => {
      if (disposed) return;
      try {
        handle = throwDice(container, roll, { reducedMotion, onDone: () => onDoneRef.current() });
      } catch {
        fallback(); // Un échec du moteur 3D ne doit jamais casser la table.
      }
    }).catch(fallback);
    return () => {
      disposed = true;
      handle?.cancel();
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
    };
  }, [roll]);

  return <div className={`dice-overlay${aboveModal ? ' dice-overlay-above-modal' : ''}`} ref={containerRef} aria-hidden="true" />;
}
