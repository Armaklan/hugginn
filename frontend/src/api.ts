import type { BoardElement, RoomState } from './types';

const API_ROOT = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const API_KEY = import.meta.env.VITE_API_KEY || '';

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_ROOT}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY ? { 'x-api-key': API_KEY } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Erreur API (${response.status})`);
  return body as T;
}

export const getRoom = (roomId: string) => apiRequest<RoomState>(`/api/rooms/${encodeURIComponent(roomId)}`);
export const createElement = (roomId: string, element: Partial<BoardElement>) => apiRequest<BoardElement>(`/api/rooms/${roomId}/elements`, { method: 'POST', body: JSON.stringify(element) });
export const updateElementRequest = (roomId: string, id: string, patch: Partial<BoardElement>) => apiRequest<BoardElement>(`/api/rooms/${roomId}/elements/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const deleteElementRequest = (roomId: string, id: string) => apiRequest<{ id: string }>(`/api/rooms/${roomId}/elements/${id}`, { method: 'DELETE' });
export const rollRequest = (roomId: string, formula: string, author: string) => apiRequest(`/api/rooms/${roomId}/rolls`, { method: 'POST', body: JSON.stringify({ formula, author }) });

export function socketUrl(roomId: string, name: string) {
  const configured = import.meta.env.VITE_WS_URL as string | undefined;
  if (configured) {
    const url = new URL(configured);
    url.searchParams.set('room', roomId);
    url.searchParams.set('name', name);
    url.searchParams.set('role', 'Maître du jeu');
    url.searchParams.set('avatar', '/avatars/lyra.svg');
    return url.toString();
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ room: roomId, name, role: 'Maître du jeu', avatar: '/avatars/lyra.svg' });
  return `${protocol}//${window.location.host}/ws?${params}`;
}
