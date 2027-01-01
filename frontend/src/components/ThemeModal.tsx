import { useEffect, useRef, useState } from 'react';
import { Check, Palette, RotateCcw } from 'lucide-react';
import type { RoomState, ThemeCustom, ThemeId } from '../types';
import { applyTheme, customFromDraft, effectiveBases, THEME_BASE_FIELDS, THEMES, themeDefinition, themeSwatch } from '../themes';
import { ModalShell } from './ModalShell';

interface ThemeModalProps {
  room: RoomState;
  onClose: () => void;
  /** Applique un thème à toute la campagne (réservé au MJ côté serveur). */
  onSelect: (theme: ThemeId) => void;
  /** Enregistre la personnalisation des couleurs de base (null = thème pur). */
  onSaveCustom: (custom: ThemeCustom | null) => void;
}

const BASE_GROUPS = ['Fonds', 'Textes', 'Accents'] as const;

/** Sélecteur de thème graphique de la campagne, ouvert par le MJ depuis le
 *  panel Paramètres. Le thème choisi est diffusé à tous les clients. Le MJ peut
 *  aussi personnaliser les couleurs de base du thème courant : l'aperçu est
 *  local et immédiat, « Appliquer à la table » le diffuse à toute la campagne. */
export default function ThemeModal({ room, onClose, onSelect, onSaveCustom }: ThemeModalProps) {
  const current = room.theme ?? 'standard';
  const savedCustom = room.themeCustom ?? null;
  const [customizing, setCustomizing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>(() => effectiveBases(current, savedCustom));

  // Référence du dernier état sauvegardé : à la fermeture, on annule tout
  // aperçu non enregistré en réappliquant ce thème-là.
  const savedRef = useRef({ theme: current, custom: savedCustom });
  savedRef.current = { theme: current, custom: savedCustom };
  useEffect(() => () => applyTheme(savedRef.current.theme, savedRef.current.custom), []);

  // Changer de thème réinitialise le brouillon et quitte la personnalisation
  // (le serveur efface aussi la personnalisation au changement de thème).
  useEffect(() => {
    setCustomizing(false);
    setDraft(effectiveBases(current, savedCustom));
  }, [current]);

  // Aperçu local en direct : on applique exactement ce qui serait sauvegardé
  // (diff épars), pour que l'aperçu et l'enregistrement ne divergent jamais.
  useEffect(() => {
    if (customizing) applyTheme(current, customFromDraft(current, draft));
  }, [customizing, draft, current]);

  const toggleCustomizing = () => {
    if (customizing) {
      applyTheme(savedRef.current.theme, savedRef.current.custom);
      setCustomizing(false);
    } else {
      setDraft(effectiveBases(current, savedCustom));
      setCustomizing(true);
    }
  };

  const saveCustom = () => onSaveCustom(customFromDraft(current, draft));

  const resetCustom = () => {
    setDraft(effectiveBases(current, null));
    onSaveCustom(null);
  };

  return <ModalShell title="Thème graphique" eyebrow="Campagne" onClose={onClose} wide>
    <div className="theme-modal-body">
      <p className="theme-modal-hint">Le thème habille l'interface de tous les joueurs de la campagne : couleurs, polices et ambiance.</p>
      <div className="theme-grid" role="listbox" aria-label="Thèmes disponibles">
        {THEMES.map((theme) => {
          const swatch = themeSwatch(theme.id, theme.id === current ? savedCustom : null);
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

      <div className="theme-custom">
        <button type="button" className="secondary-button compact theme-custom-toggle"
          aria-expanded={customizing} onClick={toggleCustomizing}>
          <Palette size={14} aria-hidden="true" />
          {customizing ? 'Masquer la personnalisation' : 'Personnaliser les couleurs'}
        </button>
        {customizing && <>
          <p className="theme-modal-hint">
            Partez du thème « {themeDefinition(current).label} » et ajustez ses couleurs de base :
            toute la palette suit. L'aperçu ci-dessous est local à votre écran ;
            « Appliquer à la table » le diffuse à tous les joueurs.
          </p>
          {BASE_GROUPS.map((group) => <div key={group} className="theme-custom-group">
            <span className="field-label">{group}</span>
            <div className="theme-custom-grid">
              {THEME_BASE_FIELDS.filter((field) => field.group === group).map((field) => <label key={field.key} className="theme-custom-field">
                <input type="color" value={draft[field.key] ?? '#000000'} aria-label={field.label}
                  onChange={(event) => setDraft((value) => ({ ...value, [field.key]: event.target.value }))} />
                <span className="theme-custom-field-label">{field.label}</span>
                <code>{draft[field.key]}</code>
              </label>)}
            </div>
          </div>)}
          <div className="theme-custom-actions">
            <button type="button" className="primary-button compact" onClick={saveCustom}>
              <Check size={14} aria-hidden="true" />Appliquer à la table
            </button>
            <button type="button" className="secondary-button compact" onClick={resetCustom}>
              <RotateCcw size={14} aria-hidden="true" />Réinitialiser les couleurs
            </button>
          </div>
        </>}
      </div>
    </div>
  </ModalShell>;
}
