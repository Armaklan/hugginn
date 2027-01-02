import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Check, FileJson, KeyRound, Pencil, Plus, RefreshCw, Shield, Swords, Trash2, UserPlus, Users, X } from 'lucide-react';
import { useAuth } from '../auth';
import { navigate } from '../router';
import {
  adminCreateCampaign, adminCreateTemplate, adminCreateUser, adminDeleteCampaign,
  adminDeleteTemplate, adminDeleteUser, adminGetTemplate, adminOverview,
  adminSetCampaignGm, adminSetCampaignMembers, adminSetCampaignTemplates, adminUpdateCampaign,
  adminUpdateTemplate, adminUpdateUser,
} from '../api';
import type { AdminOverview, Campaign, CharacterTemplate, User } from '../types';
import RavenMark from '../components/RavenMark';
import DocLink from '../components/DocLink';

type Tab = 'campaigns' | 'users' | 'templates';

export default function AdminPage() {
  const { user, logout, refreshCampaigns } = useAuth();
  const [tab, setTab] = useState<Tab>('campaigns');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setOverview(await adminOverview());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const flash = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(''), 5000);
  }, []);

  const run = useCallback(async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      await load();
      await refreshCampaigns().catch(() => undefined);
      flash(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Opération impossible.');
    }
  }, [load, refreshCampaigns, flash]);

  if (user?.role !== 'admin') {
    return <div className="auth-page"><div className="auth-card"><p className="auth-error"><AlertCircle size={15} />Cette interface est réservée à l'administrateur.</p><button className="secondary-button" onClick={() => navigate('/')}>Retour</button></div></div>;
  }

  return (
    <div className="admin-page">
      <header className="admin-header">
        <div className="auth-brand compact">
          <div className="brand-mark"><RavenMark size={36} /></div>
          <h1>HUGGINN</h1>
          <span className="admin-badge"><Shield size={13} />Administration</span>
        </div>
        <div className="campaign-select-user">
          <button className="secondary-button compact" onClick={() => navigate('/')}>← Mes campagnes</button>
          <button className="icon-button" title="Se déconnecter" onClick={() => logout()}><X size={17} /></button>
        </div>
      </header>

      <nav className="admin-tabs">
        <button className={tab === 'campaigns' ? 'active' : ''} onClick={() => setTab('campaigns')}><Swords size={16} />Campagnes</button>
        <button className={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}><Users size={16} />Utilisateurs</button>
        <button className={tab === 'templates' ? 'active' : ''} onClick={() => setTab('templates')}><FileJson size={16} />Templates de personnages</button>
      </nav>

      {error && <p className="auth-error admin-message"><AlertCircle size={15} />{error}<button onClick={() => setError('')}><X size={13} /></button></p>}
      {notice && <p className="admin-notice"><Check size={15} />{notice}</p>}

      <main className="admin-content">
        {!overview ? <p>Chargement…</p> : <>
          {tab === 'campaigns' && <CampaignsTab overview={overview} run={run} />}
          {tab === 'users' && <UsersTab overview={overview} run={run} />}
          {tab === 'templates' && <TemplatesTab overview={overview} run={run} />}
        </>}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Campagnes
// ---------------------------------------------------------------------------

function CampaignsTab({ overview, run }: { overview: AdminOverview; run: (action: () => Promise<unknown>, success: string) => Promise<void> }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [membersOf, setMembersOf] = useState<Campaign | null>(null);
  const [templatesOf, setTemplatesOf] = useState<Campaign | null>(null);
  const [gmOf, setGmOf] = useState<Campaign | null>(null);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!id.trim() || !name.trim()) return;
    run(() => adminCreateCampaign({ id: id.trim(), name: name.trim() }), `Campagne « ${name.trim()} » créée.`).then(() => { setId(''); setName(''); });
  };

  const gmName = (campaign: Campaign) => {
    if (!campaign.gmId) return null;
    return overview.users.find((u) => u.id === campaign.gmId)?.displayName ?? null;
  };

  return (
    <section>
      <form className="admin-create-form" onSubmit={submit}>
        <h3><Plus size={16} />Nouvelle campagne</h3>
        <div className="admin-form-row">
          <input value={id} onChange={(e) => setId(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))} placeholder="identifiant (ex. aldor)" pattern="[a-z0-9_-]{1,64}" required />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom de la campagne" required />
          <button type="submit" className="primary-button compact"><Plus size={15} />Créer</button>
        </div>
        <p className="admin-form-hint">L'identifiant sert dans le lien fixe : <code>/campaign/identifiant</code>. La salle est initialisée vide ; associez ensuite ses templates avec le bouton <strong>Templates</strong>.</p>
      </form>

      <div className="admin-list">
        {overview.campaigns.map((campaign) => (
          <div key={campaign.id} className="admin-list-item">
            <div className="admin-item-main">
              {editingName === campaign.id ? (
                <form className="admin-inline-form" onSubmit={(e) => { e.preventDefault(); run(() => adminUpdateCampaign(campaign.id, { name: nameDraft }), 'Campagne renommée.').then(() => setEditingName(null)); }}>
                  <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} autoFocus />
                  <button type="submit" className="icon-button" title="Enregistrer"><Check size={15} /></button>
                  <button type="button" className="icon-button" onClick={() => setEditingName(null)}><X size={15} /></button>
                </form>
              ) : <>
                <strong>{campaign.name}</strong>
                <code>/{campaign.id}</code>
                <span className="admin-item-sub">{overview.users.filter((u) => u.campaignIds.includes(campaign.id)).length} joueur(s)</span>
                <span className="admin-item-sub">{(campaign.templateIds || []).length} template(s) associé(s)</span>
                <span className="admin-item-sub">MJ : {gmName(campaign) ?? <em>admin (défaut)</em>}</span>
              </>}
            </div>
            <div className="admin-item-actions">
              <button className="secondary-button compact" onClick={() => setGmOf(campaign)}><Shield size={14} />MJ</button>
              <button className="secondary-button compact" onClick={() => setMembersOf(campaign)}><Users size={14} />Joueurs</button>
              <button className="secondary-button compact" onClick={() => setTemplatesOf(campaign)}><FileJson size={14} />Templates</button>
              <button className="icon-button" title="Renommer" onClick={() => { setEditingName(campaign.id); setNameDraft(campaign.name); }}><Pencil size={15} /></button>
              <button className="icon-button danger" title="Supprimer" onClick={() => { if (window.confirm(`Supprimer la campagne « ${campaign.name} » ? Les accès seront retirés.`)) run(() => adminDeleteCampaign(campaign.id), 'Campagne supprimée.'); }}><Trash2 size={15} /></button>
            </div>
          </div>
        ))}
        {overview.campaigns.length === 0 && <p className="admin-empty">Aucune campagne. Créez la première ci-dessus.</p>}
      </div>

      {gmOf && <GmModal campaign={gmOf} users={overview.users} onClose={() => setGmOf(null)} run={run} />}
      {membersOf && <MembersModal campaign={membersOf} users={overview.users} onClose={() => setMembersOf(null)} run={run} />}
      {templatesOf && <CampaignTemplatesModal campaign={templatesOf} templates={overview.templates} onClose={() => setTemplatesOf(null)} run={run} />}
    </section>
  );
}

function GmModal({ campaign, users, onClose, run }: { campaign: Campaign; users: User[]; onClose: () => void; run: (action: () => Promise<unknown>, success: string) => Promise<void> }) {
  // N'importe quel utilisateur peut être assigné comme MJ : le rôle passe
  // automatiquement à « mj » côté serveur.
  const candidates = users;
  const [selected, setSelected] = useState<string | null>(campaign.gmId ?? null);

  const roleLabel = (role: string) => role === 'admin' ? 'admin' : role === 'mj' ? 'MJ' : 'joueur';

  const save = () => run(
    () => adminSetCampaignGm(campaign.id, selected),
    selected ? 'MJ assigné à la campagne.' : 'MJ retiré : l’admin redevient MJ par défaut.',
  ).then(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal admin-members-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Maître du jeu de « {campaign.name} »</h3>
        <p className="admin-form-hint">
          Le MJ possède tous les droits d'administration dans cette campagne (scènes, musiques, fiches, joueurs).
          N'importe quel utilisateur peut être assigné : son rôle passe automatiquement à MJ.
          Dans les campagnes d'un autre MJ, l'administrateur est simple joueur.
          Sans MJ assigné, l'administrateur conserve les droits MJ par défaut.
        </p>
        <div className="admin-members-list">
          <label className="admin-member-row">
            <input type="radio" name="gm" checked={selected === null} onChange={() => setSelected(null)} />
            <span><strong>Aucun MJ assigné</strong><code>l'admin garde les droits MJ</code></span>
          </label>
          {candidates.map((candidate) => (
            <label key={candidate.id} className="admin-member-row">
              <input type="radio" name="gm" checked={selected === candidate.id} onChange={() => setSelected(candidate.id)} />
              <span><strong>{candidate.displayName}</strong><code>@{candidate.login}</code> <em>({roleLabel(candidate.role)})</em></span>
            </label>
          ))}
          {candidates.length === 0 && <p className="admin-empty">Aucun utilisateur. Créez-en un dans l'onglet Utilisateurs.</p>}
        </div>
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>Annuler</button>
          <button className="primary-button" onClick={save}><Check size={15} />Enregistrer</button>
        </div>
      </div>
    </div>
  );
}

function MembersModal({ campaign, users, onClose, run }: { campaign: Campaign; users: User[]; onClose: () => void; run: (action: () => Promise<unknown>, success: string) => Promise<void> }) {
  const players = users;
  const [selected, setSelected] = useState<Set<string>>(() => new Set(users.filter((u) => u.campaignIds.includes(campaign.id)).map((u) => u.id)));

  const toggle = (userId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId); else next.add(userId);
      return next;
    });
  };

  const save = () => run(() => adminSetCampaignMembers(campaign.id, [...selected]), 'Accès mis à jour.').then(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal admin-members-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Joueurs de « {campaign.name} »</h3>
        <p className="admin-form-hint">Seuls les utilisateurs cochés peuvent voir et rejoindre cette campagne.</p>
        <div className="admin-members-list">
          {players.map((player) => (
            <label key={player.id} className="admin-member-row">
              <input type="checkbox" checked={selected.has(player.id)} onChange={() => toggle(player.id)} />
              <span><strong>{player.displayName}</strong><code>@{player.login}</code></span>
            </label>
          ))}
          {players.length === 0 && <p className="admin-empty">Aucun utilisateur. Créez-en dans l'onglet Utilisateurs.</p>}
        </div>
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>Annuler</button>
          <button className="primary-button" onClick={save}><Check size={15} />Enregistrer les accès</button>
        </div>
      </div>
    </div>
  );
}

function CampaignTemplatesModal({ campaign, templates, onClose, run }: {
  campaign: Campaign;
  templates: CharacterTemplate[];
  onClose: () => void;
  run: (action: () => Promise<unknown>, success: string) => Promise<void>;
}) {
  const available = templates.filter((template) => template.valid !== false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(campaign.templateIds || []));
  const toggle = (templateId: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(templateId)) next.delete(templateId); else next.add(templateId);
    return next;
  });
  const save = () => run(
    () => adminSetCampaignTemplates(campaign.id, [...selected]),
    `Templates de « ${campaign.name} » mis à jour.`,
  ).then(onClose);

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="modal admin-members-modal" role="dialog" aria-modal="true" aria-label={`Templates de ${campaign.name}`} onClick={(event) => event.stopPropagation()}>
      <h3>Templates de « {campaign.name} »</h3>
      <p className="admin-form-hint">Seuls les templates cochés seront proposés dans « Nouveau personnage » pour cette campagne. Les fiches déjà créées ne sont pas modifiées.</p>
      <div className="admin-members-list admin-template-list">
        {available.map((template) => <label key={template.id} className="admin-member-row admin-template-row">
          <input type="checkbox" checked={selected.has(template.id)} onChange={() => toggle(template.id)} />
          <span><strong>{template.name}</strong>{template.schemaId && <code>{template.schemaId}</code>}{template.description && <small>{template.description}</small>}</span>
        </label>)}
        {available.length === 0 && <p className="admin-empty">Aucun template valide. Importez-en un dans l'onglet Templates de personnages.</p>}
      </div>
      <div className="modal-actions">
        <span className="admin-form-hint">{selected.size} sélectionné(s)</span>
        <button className="secondary-button" onClick={onClose}>Annuler</button>
        <button className="primary-button" onClick={save}><Check size={15} />Enregistrer les templates</button>
      </div>
    </div>
  </div>;
}

// ---------------------------------------------------------------------------
// Utilisateurs
// ---------------------------------------------------------------------------

function UsersTab({ overview, run }: { overview: AdminOverview; run: (action: () => Promise<unknown>, success: string) => Promise<void> }) {
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'mj' | 'user'>('user');
  const [created, setCreated] = useState<{ login: string; password: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [loginDraft, setLoginDraft] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [roleDraft, setRoleDraft] = useState<'mj' | 'user'>('user');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!displayName.trim()) return;
    try {
      const result = await adminCreateUser({ displayName: displayName.trim(), role });
      setCreated({ login: result.user.login, password: result.generatedPassword || '' });
      setDisplayName('');
      setRole('user');
      run(() => Promise.resolve(), `Utilisateur « ${result.user.displayName} » créé.`);
    } catch (err) {
      run(() => Promise.reject(err), '');
    }
  };

  const roleLabel = (r: string) => r === 'admin' ? 'Administrateur' : r === 'mj' ? 'MJ' : 'Joueur';

  return (
    <section>
      <form className="admin-create-form" onSubmit={submit}>
        <h3><UserPlus size={16} />Nouvel utilisateur</h3>
        <div className="admin-form-row">
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Nom affiché (ex. Léa Martin)" required />
          <select value={role} onChange={(e) => setRole(e.target.value as 'mj' | 'user')} aria-label="Rôle">
            <option value="user">Joueur</option>
            <option value="mj">MJ (Maître du jeu)</option>
          </select>
          <button type="submit" className="primary-button compact"><UserPlus size={15} />Créer</button>
        </div>
        <p className="admin-form-hint">Le login et le mot de passe sont générés automatiquement. Un <strong>MJ</strong> pourra être assigné comme Maître du jeu d'une campagne.</p>
      </form>

      {created && (
        <div className="admin-credentials">
          <KeyRound size={18} />
          <div>
            <strong>Identifiants à transmettre au joueur</strong>
            <p>Login : <code>{created.login}</code> · Mot de passe : <code>{created.password}</code></p>
            <span>Le mot de passe ne sera plus affiché. Notez-le maintenant.</span>
          </div>
          <button className="icon-button" onClick={() => setCreated(null)}><X size={15} /></button>
        </div>
      )}

      <div className="admin-list">
        {overview.users.map((user) => (
          <div key={user.id} className="admin-list-item">
            <div className="admin-item-main">
              {editing === user.id ? (
                <form className="admin-inline-form" onSubmit={(e) => { e.preventDefault(); run(() => adminUpdateUser(user.id, { login: loginDraft, displayName: nameDraft, role: roleDraft }), 'Utilisateur mis à jour.').then(() => setEditing(null)); }}>
                  <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="Nom affiché" autoFocus />
                  <input value={loginDraft} onChange={(e) => setLoginDraft(e.target.value)} placeholder="login" />
                  <select value={roleDraft} onChange={(e) => setRoleDraft(e.target.value as 'mj' | 'user')} aria-label="Rôle">
                    <option value="user">Joueur</option>
                    <option value="mj">MJ</option>
                  </select>
                  <button type="submit" className="icon-button" title="Enregistrer"><Check size={15} /></button>
                  <button type="button" className="icon-button" onClick={() => setEditing(null)}><X size={15} /></button>
                </form>
              ) : <>
                <strong>{user.displayName}</strong>
                <code>@{user.login}</code>
                <span className="admin-badge"><Shield size={11} />{roleLabel(user.role)}</span>
                <span className="admin-item-sub">{user.role === 'admin' ? 'toutes les campagnes' : `${user.campaignIds.length} campagne(s)`}</span>
              </>}
            </div>
            <div className="admin-item-actions">
              <button className="icon-button" title="Modifier" onClick={() => { setEditing(user.id); setLoginDraft(user.login); setNameDraft(user.displayName); setRoleDraft(user.role === 'mj' ? 'mj' : 'user'); }}><Pencil size={15} /></button>
              {user.role !== 'admin' && <>
                <button className="icon-button" title="Réinitialiser le mot de passe" onClick={() => {
                  if (!window.confirm(`Réinitialiser le mot de passe de ${user.displayName} ? Sa session sera fermée.`)) return;
                  adminUpdateUser(user.id, { resetPassword: true }).then((result) => {
                    setCreated({ login: result.user.login, password: result.generatedPassword || '' });
                    run(() => Promise.resolve(), 'Mot de passe réinitialisé.');
                  }).catch((err) => run(() => Promise.reject(err), ''));
                }}><RefreshCw size={15} /></button>
                <button className="icon-button danger" title="Supprimer" onClick={() => { if (window.confirm(`Supprimer l'utilisateur « ${user.displayName} » ?`)) run(() => adminDeleteUser(user.id), 'Utilisateur supprimé.'); }}><Trash2 size={15} /></button>
              </>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Templates de feuilles de personnage (import JSON)
// ---------------------------------------------------------------------------

function TemplatesTab({ overview, run }: { overview: AdminOverview; run: (action: () => Promise<unknown>, success: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState('');
  const [editWarning, setEditWarning] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const resetForm = () => {
    setName(''); setJsonText(''); setJsonError(''); setEditWarning(''); setEditingId(null);
  };

  const startEdit = async (template: CharacterTemplate) => {
    setLoadingTemplate(true);
    setJsonError('');
    setEditWarning('');
    try {
      const full = await adminGetTemplate(template.id);
      setEditingId(template.id);
      setName(full.name);
      setJsonText(JSON.stringify(full.schema, null, 2));
      // Un template invalide reste éditable : on affiche l'erreur pour le corriger.
      if (full.valid === false) {
        setEditWarning(`Ce template est invalide : ${full.validationError || 'schéma invalide'} Corrigez le JSON puis enregistrez : la validation sera appliquée à l’enregistrement.`);
      }
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally { setLoadingTemplate(false); }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    let schema: Record<string, unknown>;
    try {
      schema = JSON.parse(jsonText);
      if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('Le JSON doit décrire un objet.');
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON invalide.');
      return;
    }
    setJsonError('');
    try {
      const schemaName = typeof schema.name === 'string' ? schema.name : 'Template sans nom';
      if (editingId) {
        await adminUpdateTemplate(editingId, { name: name.trim() || schemaName, schema });
        await run(() => Promise.resolve(), 'Template mis à jour. Les fiches existantes migreront à leur prochaine ouverture en conservant leurs valeurs compatibles.');
      } else {
        await adminCreateTemplate({ name: name.trim() || schemaName, schema });
        await run(() => Promise.resolve(), 'Template importé. Associez-le à une campagne via Campagnes → Templates.');
      }
      resetForm();
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    }
  };

  const importFile = async (file: File) => {
    const text = await file.text();
    setJsonText(text);
    if (!name) {
      try {
        const parsed = JSON.parse(text);
        setName(typeof parsed.name === 'string' ? parsed.name : file.name.replace(/\.[^.]+$/, ''));
      } catch { setName(file.name.replace(/\.[^.]+$/, '')); }
    }
  };

  return (
    <section>
      <form className="admin-create-form" onSubmit={submit}>
        <h3><FileJson size={16} />{editingId ? 'Modifier le template' : 'Importer un template de feuille de personnage'}</h3>
        {editingId && <p className="admin-form-hint">Edition de <strong>{name}</strong>. Les fiches existantes migreront vers cette version à leur prochaine ouverture ou édition : leurs valeurs compatibles sont conservées, les autres retombent sur les défauts du nouveau template. <button type="button" className="text-button" onClick={resetForm}>Annuler l'édition</button></p>}
        {editWarning && <p className="admin-form-hint" role="alert" style={{ color: 'var(--danger, #e08080)' }}><AlertCircle size={14} /> {editWarning}</p>}
        <div className="admin-form-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du template (ex. D&D 5e)" />
          {!editingId && <button type="button" className="secondary-button compact" onClick={() => fileRef.current?.click()}><Plus size={15} />Fichier JSON…</button>}
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) importFile(file); e.target.value = ''; }} />
        </div>
        <textarea value={jsonText} onChange={(e) => setJsonText(e.target.value)} placeholder={'Collez un template « hugginn.character-sheet » version 1…\nExemple complet disponible dans le guide des feuilles de personnage'} rows={editingId ? 20 : 6} />
        <p className="admin-form-hint">Sections, éléments typés, listes de valeurs, formules et jets sont validés à l'import. Documentation : <DocLink to="/docs/character-sheets" newTab>guide des feuilles de personnage</DocLink>.</p>
        {jsonError && <p className="auth-error"><AlertCircle size={15} />{jsonError}</p>}
        <button type="submit" className="primary-button compact" disabled={!jsonText.trim() || loadingTemplate}>
          {editingId ? <><Check size={15} />Enregistrer les modifications</> : <><FileJson size={15} />Importer le template</>}
        </button>
      </form>

      <div className="admin-list">
        {overview.templates.map((template) => (
          <div key={template.id} className="admin-list-item">
            <div className="admin-item-main">
              <strong>{template.name}</strong>
              {template.schemaId && <code>{template.schemaId}</code>}
              <span className="admin-item-sub">importé le {new Date(template.createdAt).toLocaleDateString('fr-FR')}</span>
              {template.valid === false && <span className="admin-item-sub" style={{ color: 'var(--danger, #e08080)' }}>invalide</span>}
            </div>
            <div className="admin-item-actions">
              <button className="icon-button" title="Modifier" disabled={loadingTemplate} onClick={() => void startEdit(template)}><Pencil size={15} /></button>
              <button className="icon-button danger" title="Supprimer" onClick={() => { if (window.confirm(`Supprimer le template « ${template.name} » ?`)) run(() => adminDeleteTemplate(template.id), 'Template supprimé.'); }}><Trash2 size={15} /></button>
            </div>
          </div>
        ))}
        {overview.templates.length === 0 && <p className="admin-empty">Aucun template. Importez un JSON v1 pour pouvoir créer des fiches dynamiques dans les campagnes.</p>}
      </div>
    </section>
  );
}
