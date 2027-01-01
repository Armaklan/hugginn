import { useState } from 'react';
import { Check, Eye, Globe, Lock, X } from 'lucide-react';
import type { JournalNote, User } from '../types';

export interface NoteVisibilityPatch {
  visibility: 'public' | 'private';
  allowedUserIds: string[];
}

interface NoteVisibilityModalProps {
  note: JournalNote;
  /** Membres de la campagne sélectionnables (le MJ, qui a toujours accès, en est exclu). */
  members: User[];
  onClose: () => void;
  onSave: (patch: NoteVisibilityPatch) => Promise<void>;
}

/** MJ : choisit si un journal est public (toute la campagne) ou privé
 * (MJ + joueurs cochés). Le serveur reste l'autorité : un joueur non autorisé
 * ne voit pas la note dans les projections de salle. */
export default function NoteVisibilityModal({ note, members, onClose, onSave }: NoteVisibilityModalProps) {
  const [visibility, setVisibility] = useState<'public' | 'private'>(note.visibility === 'private' ? 'private' : 'public');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(note.allowedUserIds ?? []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggle = (userId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId); else next.add(userId);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave({ visibility, allowedUserIds: visibility === 'private' ? [...selected] : [] });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal note-visibility-modal" role="dialog" aria-modal="true" aria-label="Visibilité du journal" onClick={(event) => event.stopPropagation()}>
        <h3><Eye size={17} /> Visibilité de « {note.title} »</h3>
        <p className="note-visibility-hint">Choisissez qui peut voir et modifier ce journal. Le réglage s’applique à toute la campagne dès l’enregistrement.</p>
        <div className="note-visibility-options" role="radiogroup" aria-label="Visibilité du journal">
          <label className="note-visibility-option">
            <input type="radio" name="note-visibility" checked={visibility === 'public'} onChange={() => setVisibility('public')} />
            <Globe size={15} />
            <span>
              <strong>Public</strong>
              <small>Visible et modifiable par toute la campagne.</small>
            </span>
          </label>
          <label className="note-visibility-option">
            <input type="radio" name="note-visibility" checked={visibility === 'private'} onChange={() => setVisibility('private')} />
            <Lock size={15} />
            <span>
              <strong>Privé</strong>
              <small>Uniquement vous (MJ) et les joueurs cochés ci-dessous.</small>
            </span>
          </label>
        </div>
        {visibility === 'private' && <>
          <span className="note-visibility-members-label">Joueurs autorisés</span>
          <div className="admin-members-list note-visibility-members">
            {members.map((member) => (
              <label key={member.id} className="admin-member-row">
                <input
                  type="checkbox"
                  checked={selected.has(member.id)}
                  onChange={() => toggle(member.id)}
                />
                <span>
                  <strong>{member.displayName}</strong>
                  <code>@{member.login}</code>
                </span>
              </label>
            ))}
            {members.length === 0 && <p className="admin-empty">Aucun joueur dans la campagne : le journal restera visible par vous seul.</p>}
          </div>
        </>}
        {error && <p className="auth-error">{error}</p>}
        <div className="modal-actions">
          <span className="admin-form-hint">{visibility === 'private' ? `${selected.size} joueur(s) autorisé(s)` : 'Toute la campagne'}</span>
          <button className="secondary-button" onClick={onClose}><X size={14} />Annuler</button>
          <button className="primary-button" onClick={() => void save()} disabled={saving}><Check size={15} />Enregistrer</button>
        </div>
      </div>
    </div>
  );
}
