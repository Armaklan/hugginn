import { useState } from 'react';
import { Check, FileJson, X } from 'lucide-react';
import type { CharacterTemplate } from '../types';

interface CampaignTemplatesModalProps {
  /** Tous les templates valides du catalogue. */
  templates: CharacterTemplate[];
  /** Identifiants des templates déjà associés à la campagne. */
  currentTemplateIds: string[];
  loading: boolean;
  onClose: () => void;
  onSave: (templateIds: string[]) => Promise<void>;
}

/**
 * Modale de gestion des templates de feuilles de personnage associés à la
 * campagne, utilisable par le MJ depuis le panel Paramètres.
 */
export default function CampaignTemplatesModal({ templates, currentTemplateIds, loading, onClose, onSave }: CampaignTemplatesModalProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(currentTemplateIds));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggle = (templateId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(templateId)) next.delete(templateId); else next.add(templateId);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave([...selected]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal admin-members-modal" role="dialog" aria-modal="true" aria-label="Gérer les templates de la campagne" onClick={(e) => e.stopPropagation()}>
        <h3><FileJson size={16} /> Templates de la campagne</h3>
        <p className="admin-form-hint">Seuls les templates cochés seront proposés dans « Nouveau personnage ». Les fiches déjà créées ne sont pas modifiées.</p>
        {loading ? <p className="admin-empty">Chargement…</p> : <div className="admin-members-list admin-template-list">
          {templates.map((template) => (
            <label key={template.id} className="admin-member-row admin-template-row">
              <input type="checkbox" checked={selected.has(template.id)} onChange={() => toggle(template.id)} />
              <span>
                <strong>{template.name}</strong>
                {template.schemaId && <code>{template.schemaId}</code>}
                {template.description && <small>{template.description}</small>}
              </span>
            </label>
          ))}
          {templates.length === 0 && <p className="admin-empty">Aucun template valide dans le catalogue. L'administrateur peut en importer depuis l'interface d'administration.</p>}
        </div>}
        {error && <p className="auth-error">{error}</p>}
        <div className="modal-actions">
          <span className="admin-form-hint">{selected.size} template(s) sélectionné(s)</span>
          <button className="secondary-button" onClick={onClose}><X size={14} />Annuler</button>
          <button className="primary-button" onClick={() => void save()} disabled={saving || loading}><Check size={15} />Enregistrer</button>
        </div>
      </div>
    </div>
  );
}
