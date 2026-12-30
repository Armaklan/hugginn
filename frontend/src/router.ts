import { useCallback, useEffect, useState } from 'react';

/**
 * Routage minimal par History API :
 *   /              → accueil (connexion ou choix de campagne)
 *   /admin         → interface d'administration
 *   /campaign/:id  → lien fixe vers le cœur d'une campagne
 */

export type Route =
  | { name: 'home' }
  | { name: 'admin' }
  | { name: 'campaign'; campaignId: string }
  | { name: 'not-found' };

export function parseRoute(path: string): Route {
  const cleaned = path.replace(/\/+$/, '') || '/';
  if (cleaned === '/') return { name: 'home' };
  if (cleaned === '/admin') return { name: 'admin' };
  const match = cleaned.match(/^\/campaign\/([a-zA-Z0-9_-]{1,64})$/);
  if (match) return { name: 'campaign', campaignId: match[1] };
  return { name: 'not-found' };
}

export function navigate(to: string) {
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname));
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return route;
}

export function useNavigate() {
  return useCallback((to: string) => navigate(to), []);
}
