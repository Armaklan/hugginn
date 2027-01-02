import { useState } from 'react';
import { BookOpen, Check, Dices, FileJson, Plus, X } from 'lucide-react';
import type { DiceSystem } from '../types';
import { ModalShell } from './ModalShell';
import DocLink from './DocLink';

interface DiceSystemsModalProps {
  /** Systèmes de la campagne (manuels + contribués par les templates). */
  systems: DiceSystem[];
  onClose: () => void;
  /** Remplace les systèmes saisis par le MJ (tableau JSON brut, validé côté serveur). */
  onSave: (systems: unknown[]) => Promise<void>;
}

/** Squelette inséré par « Ajouter » pour guider la saisie. */
const SKELETON = {
  id: 'dMonSysteme',
  label: 'Mon système',
  dice: [
    { role: 'de1', count: 1, sides: 10, min: 0, color: '#000000', label: 'Dé 1' },
    { role: 'de2', count: 1, sides: 10, min: 0, color: '#ffffff', label: 'Dé 2' },
  ],
  result: 'abs(de1 - de2)',
  flags: [
    { id: 'critique', label: 'Réussite critique', when: '(de1 == de2) * (de1 > 0)' },
  ],
};

/** Retire les métadonnées de provenance avant édition. */
function editable(system: DiceSystem): Record<string, unknown> {
  const { source, sourceTemplateId, sourceTemplateName, ...rest } = system;
  return rest;
}

/**
 * Modale MJ des systèmes de dés déclaratifs de la campagne. Les systèmes
 * contribués par les templates associés sont affichés en lecture seule (ils se
 * modifient dans le template) ; les systèmes manuels s'éditent en JSON, validé
 * côté serveur (jeton « d… », dés colorés, faces 0..N-1, formule de résultat
 * et drapeaux sans eval).
 */
export default function DiceSystemsModal({ systems, onClose, onSave }: DiceSystemsModalProps) {
  const contributed = systems.filter((system) => system.source === 'template');
  const manual = systems.filter((system) => system.source !== 'template');
  const [text, setText] = useState(() => JSON.stringify(manual.map(editable), null, 2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const addSkeleton = () => {
    try {
      const current = JSON.parse(text);
      const list = Array.isArray(current) ? current : [];
      setText(JSON.stringify([...list, SKELETON], null, 2));
      setError('');
    } catch {
      setError('Le JSON actuel est invalide : corrigez-le avant d’ajouter un système.');
    }
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const parsed: unknown = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error('Un tableau JSON de systèmes est attendu.');
      await onSave(parsed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Systèmes de dés" eyebrow="Campagne" onClose={onClose} wide>
      {/* .modal n'a pas de padding propre : le corps porte le sien, comme les
          autres modales (scene-form-body, element-edit-body…). */}
      <div className="dice-systems-body">
      <p className="admin-form-hint">
        Un système définit un jeton utilisable dans les formules (ex. <code>dQin</code>) : dés colorés,
        faces 0..N-1 (<code>min: 0</code>), formule de résultat et drapeaux (critiques…) évalués sans <code>eval</code>.
        Les formules utilisent les rôles des dés et les opérations + - * / %, les comparaisons (== != &lt; &lt;= &gt; &gt;=)
        et les fonctions abs, min, max, floor, ceil, round, clamp, if.
      </p>
      <p className="admin-form-hint dice-systems-doc-link"><DocLink to="/docs/dice-systems" newTab><BookOpen size={13} />Consulter le guide des systèmes de dés</DocLink></p>
      {contributed.length > 0 && <div className="admin-members-list">
        {contributed.map((system) => (
          <div key={system.id} className="admin-member-row">
            <Dices size={14} />
            <span>
              <strong>{system.id}</strong> — {system.label}
              <small>Fourni par le template « {system.sourceTemplateName || system.sourceTemplateId} » (lecture seule)</small>
            </span>
          </div>
        ))}
      </div>}
      <label className="admin-form-hint" htmlFor="dice-systems-json">Systèmes saisis par le MJ ({manual.length}) :</label>
      <textarea
        id="dice-systems-json"
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={14}
        spellCheck={false}
        style={{ width: '100%', fontFamily: 'monospace', fontSize: '12px', background: '#11131a', color: '#eee', border: '1px solid #2a2f3a', borderRadius: '6px', padding: '10px' }}
      />
      {error && <p className="auth-error">{error}</p>}
      <div className="modal-actions">
        <button className="secondary-button" onClick={addSkeleton}><Plus size={14} />Ajouter un système</button>
        <span style={{ flex: 1 }} />
        <button className="secondary-button" onClick={onClose}><X size={14} />Annuler</button>
        <button className="primary-button" onClick={() => void save()} disabled={saving}><Check size={15} />Enregistrer</button>
      </div>
      <p className="admin-form-hint"><FileJson size={12} /> Astuce : un template de fiche peut déclarer ses propres systèmes (clé <code>diceSystems</code>) — ils rejoignent automatiquement la campagne quand le template y est associé.</p>
      </div>
    </ModalShell>
  );
}
