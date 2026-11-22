import { client, onUnauthorized, setLegacyToken } from '@/trpc-client';
import { create } from 'zustand';

// Whether the browser has a session. The session itself is an HttpOnly
// cookie that scripts cannot read, so the page asks the server.
export type SessionStore = {
  // null while asking the server.
  loggedIn: boolean | null;
  setLoggedIn: (loggedIn: boolean) => void;
};

export const useSession = create<SessionStore>()((set) => ({
  loggedIn: null,
  setLoggedIn: (loggedIn) => set({ loggedIn }),
}));

onUnauthorized(() => useSession.getState().setLoggedIn(false));

(async () => {
  // Older versions kept the session id in localStorage. Extending the
  // session once with it moves it into the cookie.
  let legacy: string | null = null;
  try {
    legacy = localStorage.getItem('sessionToken');
    localStorage.removeItem('sessionToken');
  } catch {}
  if (legacy) {
    setLegacyToken(legacy);
    await client.user.extend.mutate().catch(() => {});
    setLegacyToken(null);
  }
  try {
    await client.user.getSessionInfo.query();
    useSession.getState().setLoggedIn(true);
  } catch {
    useSession.getState().setLoggedIn(false);
  }
})();
