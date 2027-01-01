import { useCallback, useEffect, useState } from 'react';
import { loadCollapsedFolderIds, saveCollapsedFolderIds, toggleFolderCollapsed, type FolderKind } from './folders';

/**
 * État plié/déplié des dossiers d'un panel, persisté localement par
 * utilisateur, campagne et type de collection (jamais synchronisé).
 */
export function useCollapsedFolders(roomId: string, kind: FolderKind) {
  const [collapsedIds, setCollapsedIds] = useState<string[]>(() => loadCollapsedFolderIds(roomId, kind));

  // Change de campagne ou de collection : recharge le réglage local associé.
  useEffect(() => {
    setCollapsedIds(loadCollapsedFolderIds(roomId, kind));
  }, [roomId, kind]);

  const toggle = useCallback((folderId: string) => {
    setCollapsedIds((current) => {
      const next = toggleFolderCollapsed(current, folderId);
      saveCollapsedFolderIds(roomId, kind, next);
      return next;
    });
  }, [roomId, kind]);

  return { collapsedIds, toggle };
}
