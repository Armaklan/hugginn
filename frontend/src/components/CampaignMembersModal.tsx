import { useState } from 'react';
import { Check, Users, X } from 'lucide-react';
import type { User } from '../types';

interface CampaignMembersModalProps {
  /** Tous les comptes associables (hors admin global). */
  users: User[];
  /** Identifiants des membres actuels de la campagne. */
  currentMemberIds: string[];
  loading: boolean;
  onClose: () => void;
  onSave: (userIds: string[]) => Promise<void>;
}

/**
 * Modale de gestion des accès à la campagne, utilisable par le MJ depuis le
 * panel Paramètres. Coche les comptes autorisés à rejoindre la partie.
 * Le serveur garantit que le MJ conserve toujours l'accès.
 */
export default function CampaignMembersModal({ users, currentMemberIds, loading, onClose, onSave }: CampaignMembersModalProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(currentMemberIds));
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
      <div className="modal admin-members-modal" role="dialog" aria-modal="true" aria-label="Gérer les accès à la campagne" onClick={(e) => e.stopPropagation()}>
        <h3><Users size={16} /> Accès à la campagne</h3>
        <p className="admin-form-hint">Seuls les utilisateurs cochés peuvent voir et rejoindre cette campagne. Le MJ conserve toujours l'accès.</p>
        {loading ? <p className="admin-empty">Chargement…</p> : <div className="admin-members-list">
          {users.map((user) => (
            <label key={user.id} className="admin-member-row">
              <input
                type="checkbox"
                checked={selected.has(user.id)}
                onChange={() => toggle(user.id)}
              />
              <span>
                <strong>{user.displayName}</strong>
                <code>@{user.login}</code>
                {user.role === 'admin' && <em> (admin)</em>}
                {user.role === 'mj' && <em> (MJ)</em>}
              </span>
            </label>
          ))}
          {users.length === 0 && <p className="admin-empty">Aucun utilisateur disponible. L'administrateur peut en créer depuis l'interface d'administration.</p>}
        </div>}
        {error && <p className="auth-error">{error}</p>}
        <div className="modal-actions">
          <span className="admin-form-hint">{selected.size} joueur(s) sélectionné(s)</span>
          <button className="secondary-button" onClick={onClose}><X size={14} />Annuler</button>
          <button className="primary-button" onClick={() => void save()} disabled={saving || loading}><Check size={15} />Enregistrer</button>
        </div>
      </div>
    </div>
  );
}
