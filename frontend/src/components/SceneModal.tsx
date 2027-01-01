import { useState, type FormEvent, type ReactNode } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { ModalShell } from './Modals';
import type { ScenePayload } from '../api';
import type { SceneSummary, SceneVisibility } from '../types';

interface SceneModalProps {
  scene?: SceneSummary | null;
  defaultChapter?: string;
  onClose: () => void;
  onSubmit: (payload: ScenePayload) => Promise<void>;
}

export default function SceneModal({ scene, defaultChapter = '', onClose, onSubmit }: SceneModalProps) {
  const [name, setName] = useState(scene?.name || '');
  const [chapter, setChapter] = useState(scene?.chapter ?? defaultChapter);
  const [visibility, setVisibility] = useState<SceneVisibility>(scene?.visibility || 'public');
  // Couleur de fond du tableau : '' suit la couleur du thème actif. En création,
  // la scène suit le thème par défaut ; en édition, on repart de la valeur stockée.
  const [followTheme, setFollowTheme] = useState(scene ? !scene.backgroundColor : true);
  const [backgroundColor, setBackgroundColor] = useState(scene?.backgroundColor || '#171b22');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError('Donnez un nom à la scène.'); return; }
    setBusy(true);
    setError('');
    try {
      await onSubmit({ name: name.trim(), chapter: chapter.trim(), visibility, backgroundColor: followTheme ? '' : backgroundColor });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Enregistrement impossible.');
      setBusy(false);
    }
  };

  const visibilityOption = (value: SceneVisibility, title: string, description: string, icon: ReactNode) => (
    <label className={`scene-visibility-option ${visibility === value ? 'selected' : ''}`}>
      <input type="radio" name="scene-visibility" value={value} checked={visibility === value} onChange={() => setVisibility(value)} />
      <span className="scene-visibility-icon">{icon}</span>
      <span><strong>{title}</strong><small>{description}</small></span>
    </label>
  );

  return (
    <ModalShell title={scene ? 'Modifier la scène' : 'Nouvelle scène'} eyebrow="TABLEAU BLANC DE CAMPAGNE" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="scene-form-body">
          <label className="scene-form-field">
            <span className="field-label">NOM DE LA SCÈNE</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. La crypte oubliée" autoFocus maxLength={80} required />
          </label>
          <label className="scene-form-field">
            <span className="field-label">CHAPITRE / SOUS-TITRE</span>
            <input value={chapter} onChange={(event) => setChapter(event.target.value)} placeholder="Ex. Chapitre 2 · Les profondeurs" maxLength={120} />
          </label>
          <fieldset className="scene-visibility-field">
            <legend className="field-label">VISIBILITÉ DANS LA NAVIGATION</legend>
            {visibilityOption('public', 'Visible par tous', 'Les joueurs peuvent la consulter et naviguer jusqu’à elle.', <Eye size={18} />)}
            {visibilityOption('private', 'Privée', 'Visible uniquement par vous, pour préparer vos scènes.', <EyeOff size={18} />)}
          </fieldset>
          <div className="scene-form-field">
            <span className="field-label">COULEUR DE FOND DU TABLEAU</span>
            <div className="scene-color-row">
              <input type="color" value={backgroundColor} disabled={followTheme} aria-label="Couleur de fond du tableau"
                onChange={(event) => { setBackgroundColor(event.target.value); setFollowTheme(false); }} />
              <code className="scene-color-value">{followTheme ? 'couleur du thème' : backgroundColor}</code>
              <label className="scene-color-theme">
                <input type="checkbox" checked={followTheme} onChange={(event) => setFollowTheme(event.target.checked)} />
                Suivre la couleur du thème
              </label>
            </div>
          </div>
          <p className="scene-form-hint">Chaque scène possède son propre tableau blanc. Pour déplacer tous les joueurs, activez ensuite une scène visible par tous.</p>
          {error && <p className="auth-error"><AlertCircle size={15} />{error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" className="text-button" onClick={onClose}>Annuler</button>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Enregistrement…' : scene ? 'Enregistrer' : 'Créer la scène'}</button>
        </footer>
      </form>
    </ModalShell>
  );
}
