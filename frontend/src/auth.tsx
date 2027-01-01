import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getStoredToken, loginRequest, logoutRequest, meRequest, storeToken } from './api';
import type { Campaign, User } from './types';

type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  campaigns: Campaign[];
  login: (login: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshCampaigns: () => Promise<Campaign[]>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);

  useEffect(() => {
    const onExpired = () => { setUser(null); setCampaigns([]); setStatus('anonymous'); };
    window.addEventListener('hugginn:session-expired', onExpired);
    return () => window.removeEventListener('hugginn:session-expired', onExpired);
  }, []);

  useEffect(() => {
    let disposed = false;
    if (!getStoredToken()) { setStatus('anonymous'); return; }
    meRequest()
      .then((me) => {
        if (disposed) return;
        setUser(me.user);
        setCampaigns(me.campaigns);
        setStatus('authenticated');
      })
      .catch(() => {
        if (disposed) return;
        storeToken('');
        setUser(null);
        setCampaigns([]);
        setStatus('anonymous');
      });
    return () => { disposed = true; };
  }, []);

  const login = useCallback(async (loginName: string, password: string) => {
    const result = await loginRequest(loginName, password);
    storeToken(result.token);
    setUser(result.user);
    setCampaigns(result.campaigns);
    setStatus('authenticated');
    return result.user;
  }, []);

  const logout = useCallback(async () => {
    try { await logoutRequest(); } catch { /* session déjà invalide */ }
    storeToken('');
    setUser(null);
    setCampaigns([]);
    setStatus('anonymous');
  }, []);

  const refreshCampaigns = useCallback(async () => {
    const me = await meRequest();
    setUser(me.user);
    setCampaigns(me.campaigns);
    // Un « me » réussi prouve que la session est valide : c'est notamment le
    // cas après une connexion via lien d'invitation, où le jeton est stocké
    // hors du contexte. Sans ce passage à « authenticated », le routage
    // retombe sur l'écran de connexion avant d'atteindre la campagne.
    setStatus('authenticated');
    return me.campaigns;
  }, []);

  const value = useMemo(() => ({ status, user, campaigns, login, logout, refreshCampaigns }), [status, user, campaigns, login, logout, refreshCampaigns]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth doit être utilisé dans un AuthProvider');
  return context;
}
