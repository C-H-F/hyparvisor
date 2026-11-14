import { client } from '@/trpc-client';
import { useEffect, useState } from 'react';

export type HostMessage = Awaited<
  ReturnType<typeof client.system.getMessages.query>
>[number];

// ok: nothing to do, attention: small steps like an update or a reboot,
// critical: an error that needs the user, e.g. a crashed VM.
export type HostStatus = 'ok' | 'attention' | 'critical';

const MAX_AGE = 30 * 1000;
let pending: Promise<HostMessage[]> | null = null;
let loadedAt = 0;

// One request per page load, shared by all components that need the messages.
function loadMessages() {
  if (!pending || Date.now() - loadedAt > MAX_AGE) {
    loadedAt = Date.now();
    pending = client.system.getMessages.query().catch(() => []);
  }
  return pending;
}

export function useHostMessages() {
  const [messages, setMessages] = useState<HostMessage[] | null>(null);
  useEffect(() => {
    let active = true;
    loadMessages().then((x) => {
      if (active) setMessages(x);
    });
    return () => {
      active = false;
    };
  }, []);
  return messages;
}

export function hostStatus(messages: HostMessage[] | null): HostStatus | null {
  if (!messages) return null;
  if (messages.some((x) => x.severity === 'error')) return 'critical';
  return messages.length > 0 ? 'attention' : 'ok';
}
