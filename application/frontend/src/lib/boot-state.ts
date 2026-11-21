import { client } from '@/trpc-client';
import { useEffect, useState } from 'react';

export type BootState = Awaited<
  ReturnType<typeof client.system.getBootState.query>
>;

// The boot state only changes with a reboot, which reloads the page. One
// request per page load is enough.
let pending: Promise<BootState | null> | null = null;

// Whether the host runs from a boot snapshot. null while loading or if the
// server cannot tell.
export function useBootState() {
  const [state, setState] = useState<BootState | null>(null);
  useEffect(() => {
    let active = true;
    pending ??= client.system.getBootState.query().catch(() => null);
    pending.then((x) => {
      if (active) setState(x);
    });
    return () => {
      active = false;
    };
  }, []);
  return state;
}
