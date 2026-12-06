import { client } from '@/trpc-client';
import { useEffect } from 'react';
import { create } from 'zustand';
import { newVersionMessage } from './new-version';

export type HostMessage = Awaited<
  ReturnType<typeof client.system.getMessages.query>
>[number];
export type UpdatePackage = Awaited<
  ReturnType<typeof client.system.getUpdates.query>
>['packages'][number];

// ok: nothing to do, attention: small steps like an update or a reboot,
// critical: an error that needs the user, e.g. a crashed VM.
export type HostStatus = 'ok' | 'attention' | 'critical';

// Messages are loaded again on a new page if they are older than this.
const MESSAGES_MAX_AGE = 30 * 1000;
// Everything is checked again after this, even if nobody clicks.
const REFRESH_INTERVAL = 15 * 60 * 1000;

type HostStore = {
  messages: HostMessage[] | null;
  messagesAt: number;
  // Null until the updates are checked for the first time.
  updates: UpdatePackage[] | null;
  updatesAt: number;
  // Servers of [hyparvisor] the last check could not reach: the updates
  // came without them.
  unreachable: string[];
  checkingUpdates: boolean;
  hostname: string | null;
  // Loads the host name once; renaming the host sets it.
  loadHostname: () => void;
  setHostname: (hostname: string) => void;
  // Loads the messages unless they are younger than maxAge.
  loadMessages: (maxAge?: number) => Promise<void>;
  // Asks the package manager for updates and refreshes the messages, so the
  // update notice matches the list.
  checkUpdates: () => Promise<void>;
};

let pendingMessages: Promise<void> | null = null;
let pendingUpdates: Promise<void> | null = null;
let pendingHostname: Promise<void> | null = null;

// One store for all components, so the header, the host panel and the pages
// show the same state and share their requests.
export const useHostStore = create<HostStore>()((set, get) => ({
  messages: null,
  messagesAt: 0,
  updates: null,
  updatesAt: 0,
  unreachable: [],
  checkingUpdates: false,
  hostname: null,
  loadHostname: () => {
    if (get().hostname !== null || pendingHostname) return;
    pendingHostname = client.system.getHostInfo
      .query()
      .then((x) => set({ hostname: x.hostname }))
      .catch(() => {})
      .finally(() => {
        pendingHostname = null;
      });
  },
  setHostname: (hostname) => set({ hostname }),
  loadMessages: (maxAge = MESSAGES_MAX_AGE) => {
    if (pendingMessages) return pendingMessages;
    if (get().messages && Date.now() - get().messagesAt < maxAge)
      return Promise.resolve();
    // The messages of the host, and whether this tab runs an old version
    // of the interface.
    pendingMessages = Promise.all([
      client.system.getMessages.query(),
      newVersionMessage(),
    ])
      .then(([messages, newVersion]) =>
        set({
          messages: newVersion ? [newVersion, ...messages] : messages,
          messagesAt: Date.now(),
        })
      )
      .catch(() => set((x) => ({ messages: x.messages ?? [] })))
      .finally(() => {
        pendingMessages = null;
      });
    return pendingMessages;
  },
  checkUpdates: () => {
    if (pendingUpdates) return pendingUpdates;
    set({ checkingUpdates: true });
    pendingUpdates = client.system.getUpdates
      .query()
      .then((x) =>
        set({
          updates: x.packages,
          updatesAt: Date.now(),
          unreachable: x.unreachable,
        })
      )
      .catch(() => {})
      .finally(() => {
        pendingUpdates = null;
        set({ checkingUpdates: false });
      })
      .then(() => get().loadMessages(0));
    return pendingUpdates;
  },
}));

// Checks everything every REFRESH_INTERVAL while a page shows host
// information. A timestamp instead of a plain interval, so that changing the
// page does not restart the 15 minutes.
let lastRefresh = Date.now();
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;
function useRefresh() {
  useEffect(() => {
    users++;
    timer ??= setInterval(() => {
      if (Date.now() - lastRefresh < REFRESH_INTERVAL) return;
      lastRefresh = Date.now();
      useHostStore.getState().checkUpdates();
    }, 60 * 1000);
    return () => {
      if (--users === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
}

export function useHostMessages() {
  useRefresh();
  const messages = useHostStore((x) => x.messages);
  useEffect(() => {
    useHostStore.getState().loadMessages();
  }, []);
  return messages;
}

// The list of available updates, checked on first use and then with the
// regular refresh. `check` forces a new check.
export function useUpdates() {
  useRefresh();
  const packages = useHostStore((x) => x.updates);
  const checking = useHostStore((x) => x.checkingUpdates);
  const unreachable = useHostStore((x) => x.unreachable);
  const check = useHostStore((x) => x.checkUpdates);
  useEffect(() => {
    const { updates, updatesAt } = useHostStore.getState();
    if (!updates || Date.now() - updatesAt > REFRESH_INTERVAL) check();
  }, []);
  return { packages, checking, unreachable, check };
}

export function useHostname() {
  const hostname = useHostStore((x) => x.hostname);
  useEffect(() => {
    useHostStore.getState().loadHostname();
  }, []);
  return hostname;
}

export function hostStatus(messages: HostMessage[] | null): HostStatus | null {
  if (!messages) return null;
  if (messages.some((x) => x.severity === 'error')) return 'critical';
  return messages.length > 0 ? 'attention' : 'ok';
}
