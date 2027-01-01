import { Check } from 'lucide-react';
import type { RoomState, ThemeId } from '../types';
import { THEMES, themeSwatch } from '../themes';
import { ModalShell } from './ModalShell';

interface ThemeModalProps {
  room: RoomState;
  onClose: () => void;
  /** Applique un thème à toute la campagne (réservé au MJ côté serveur). */
  onSelect: (theme: ThemeId) => void;
}

/** Sélecteur de thème graphique de la campagne, ouvert par le MJ depuis le
 *  panel Paramètres. Le thème choisi est diffusé à tous les clients. */
export default function ThemeModal({ room, onClose, onSelect }: ThemeModalProps) {
  const current = room.theme ?? 'standard';
  return <ModalShell title="Thème graphique" eyebrow="Campagne" onClose={onClose} wide>
    <div className="theme-modal-body">
      <p className="theme-modal-hint">Le thème habille l'interface de tous les joueurs de la campagne : couleurs, polices et ambiance.</p>
      <div className="theme-grid" role="listbox" aria-label="Thèmes disponibles">
        {THEMES.map((theme) => {
          const swatch = themeSwatch(theme.id);
          const active = theme.id === current;
          return <button type="button" key={theme.id} role="option" aria-selected={active}
            className={'theme-card' + (active ? ' active' : '')}
            onClick={() => onSelect(theme.id)}>
            <span className="theme-preview" style={{ background: swatch.bg }} aria-hidden="true">
              <span className="theme-preview-panel" style={{ background: swatch.panel, borderColor: swatch.accent }}>
                <span className="theme-preview-line" style={{ background: swatch.text }} />
                <span className="theme-preview-line short" style={{ background: swatch.text }} />
                <span className="theme-preview-button" style={{ background: swatch.accent }} />
              </span>
              {active && <span className="theme-preview-check"><Check size={13} /></span>}
            </span>
            <span className="theme-card-copy">
              <strong>{theme.label}</strong>
              <small>{theme.description}</small>
            </span>
          </button>;
        })}
      </div>
    </div>
  </ModalShell>;
}
