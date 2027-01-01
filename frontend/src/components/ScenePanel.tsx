import { Eye, EyeOff, Play, Plus, Settings2, Trash2 } from 'lucide-react';
import type { Presence, RoomState, User } from '../types';

interface ScenePanelProps {
  room: RoomState;
  user: User;
  presence: Presence[];
  onJoinScene: (sceneId: string) => void;
  onCreateScene: () => void;
  onEditScene: (sceneId: string) => void;
  onActivateScene: (sceneId: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onSceneSettings: () => void;
}

export default function ScenePanel({ room, user, presence, onJoinScene, onCreateScene, onEditScene, onActivateScene, onDeleteScene, onSceneSettings }: ScenePanelProps) {
  const isAdmin = room.isGm;
  const currentLive = room.sceneId && room.sceneId === room.activeSceneId;
  return (
    <div className="scene-panel">
      <div className="scene-panel-current">
        <div className="scene-panel-current-copy">
          <strong>{room.scene}</strong>
          <small>{room.chapter || 'Scène de campagne'}</small>
          <span className="scene-panel-badges">
            {currentLive ? <span className="scene-live"><i />EN COURS</span> : room.sceneId ? <span className="scene-live consultation"><i />CONSULTATION</span> : null}
            {room.sceneVisibility === 'private' && <span className="scene-privacy-badge">PRIVÉE</span>}
          </span>
        </div>
        <button className="icon-button tiny" title={isAdmin ? 'Réglages de la scène' : 'Informations sur la scène'} onClick={onSceneSettings}><Settings2 size={15} /></button>
      </div>

      <div className="nav-label nav-label-row">
        <span>SCÈNES</span>
        <span className="scene-presence-count">{presence.length} ici</span>
        {isAdmin && <button className="icon-button tiny" title="Créer une scène" onClick={onCreateScene}><Plus size={14} /></button>}
      </div>
      <div className="scene-list">
        {room.scenes.map((scene) => {
          const current = scene.id === room.sceneId;
          const active = scene.id === room.activeSceneId;
          const privateScene = scene.visibility === 'private';
          return (
            <div key={scene.id} className={`scene-nav-item ${current ? 'current' : ''}`}>
              <button className="scene-nav-main" onClick={() => onJoinScene(scene.id)} title={`Consulter « ${scene.name} »`}>
                <span className={`campaign-dot ${privateScene ? 'orange' : 'purple'}`} />
                <span className="scene-nav-copy">
                  <strong>{scene.name}</strong>
                  <small>{privateScene ? <><EyeOff size={10} /> Privée · vous seul</> : <><Eye size={10} /> Visible par tous</>}</small>
                </span>
                <span className="scene-nav-flags">{active && <span className="scene-active-flag">ACTIVE</span>}{current && <span className="scene-current-flag">ICI</span>}</span>
              </button>
              {isAdmin && <div className="scene-nav-actions">
                <button className="icon-button tiny" title="Modifier le nom ou la visibilité" onClick={() => onEditScene(scene.id)}><Settings2 size={13} /></button>
                <button
                  className="icon-button tiny scene-activate-button"
                  title={privateScene ? 'Rendez la scène visible pour pouvoir déplacer les joueurs' : active ? 'Réactiver et ramener tous les joueurs' : 'Activer et déplacer tous les joueurs'}
                  disabled={privateScene}
                  onClick={() => onActivateScene(scene.id)}
                ><Play size={12} /></button>
                <button
                  className="icon-button tiny danger"
                  title={room.scenes.length <= 1 ? 'Impossible de supprimer la dernière scène de la campagne' : `Supprimer « ${scene.name} » et son tableau blanc`}
                  disabled={room.scenes.length <= 1}
                  onClick={() => onDeleteScene(scene.id)}
                ><Trash2 size={12} /></button>
              </div>}
            </div>
          );
        })}
        {room.scenes.length === 0 && <p className="scene-list-empty">Aucune scène visible pour le moment.</p>}
      </div>
      {isAdmin && <button className="add-scene-button" onClick={onCreateScene}><Plus size={13} />Nouvelle scène</button>}
    </div>
  );
}
