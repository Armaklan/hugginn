import { useState, type FormEvent } from 'react';
import { FileJson, Plus, RefreshCw } from 'lucide-react';
import type { CharacterTemplate } from '../types';
import { ModalShell } from './ModalShell';

export default function CharacterCreateModal({ templates, loading = false, loadError = '', onRetry, onClose, onCreate }: {
  templates: CharacterTemplate[];
  loading?: boolean;
  loadError?: string;
  onRetry?: () => void;
  onClose: () => void;
  onCreate: (payload: { templateId: string; name: string }) => Promise<void>;
}) {
  const [templateId, setTemplateId] = useState(templates[0]?.id || '');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selected = templates.find((template) => template.id === templateId) || templates[0];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const chosen = templates.find((template) => template.id === templateId) || templates[0];
    if (!chosen || !name.trim() || saving || loading || loadError) return;
    setSaving(true);
    setError('');
    try { await onCreate({ templateId: chosen.id, name: name.trim() }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Création impossible.'); }
    finally { setSaving(false); }
  };

  return <ModalShell title="Nouveau personnage" eyebrow="FEUILLE DE PERSONNAGE" onClose={saving ? () => undefined : onClose}>
    <form onSubmit={submit}>
      <div className="character-create-body">
        {loading ? <div className="character-create-empty" role="status"><RefreshCw size={24} className="spin" /><p>Chargement des templates…</p><span>Lecture des templates associés à cette campagne.</span></div>
          : loadError ? <div className="character-create-empty" role="alert"><FileJson size={25} /><p>Impossible de charger les templates.</p><span>{loadError}</span><button type="button" className="secondary-button compact character-create-retry" onClick={onRetry}><RefreshCw size={13} />Réessayer</button></div>
          : templates.length === 0 ? <div className="character-create-empty"><FileJson size={25} /><p>Aucun template n’est associé à cette campagne.</p><span>Un administrateur peut les associer depuis <strong>Administration → Campagnes → Templates</strong>. Les fiches déjà créées restent disponibles.</span></div>
          : <>
            <label className="character-create-field"><span className="field-label">NOM DU PERSONNAGE</span><input autoFocus value={name} maxLength={80} required placeholder="Ex. Lyra Valen" onChange={(event) => setName(event.target.value)} /></label>
            <label className="character-create-field"><span className="field-label">TEMPLATE À UTILISER</span><select value={selected?.id || ''} onChange={(event) => setTemplateId(event.target.value)}>{templates.map((template) => <option key={template.id} value={template.id}>{template.name}{template.schemaId && template.schemaId !== template.name ? ` (${template.schemaId})` : ''}</option>)}</select></label>
            {selected?.schema && <div className="character-create-preview"><strong>{selected.schema.name}</strong><p>{selected.schema.description || 'Feuille de personnage personnalisée.'}</p><span>{selected.schema.sections.length} section{selected.schema.sections.length > 1 ? 's' : ''} · {selected.schema.sections.reduce((total, section) => total + section.elements.length, 0)} éléments</span></div>}
          </>}
        {error && <p className="dynamic-sheet-error" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button type="button" className="text-button" disabled={saving} onClick={onClose}>Annuler</button><button type="submit" className="primary-button" disabled={saving || loading || Boolean(loadError) || !name.trim() || templates.length === 0}><Plus size={15} />{saving ? 'Création…' : 'Créer le personnage'}</button></footer>
    </form>
  </ModalShell>;
}
