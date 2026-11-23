import { client } from '@/trpc-client';
import { useEffect, useState } from 'react';

export type HostMetrics = Awaited<
  ReturnType<typeof client.host.getMetrics.query>
>;
export type HostSample = HostMetrics['samples'][number];

const HOUR = 60 * 60 * 1000;

// The measurements of the host of the last hour. Asks every few seconds for
// the samples taken since the last answer only.
export function useHostMetrics() {
  const [metrics, setMetrics] = useState<HostMetrics | null>(null);
  useEffect(() => {
    let active = true;
    let since = 0;
    let samples: HostSample[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      let interval = 5000;
      try {
        const answer = await client.host.getMetrics.query({ since });
        if (!active) return;
        interval = answer.interval;
        samples = [...samples, ...answer.samples].filter(
          (x) => x.time > Date.now() - HOUR
        );
        since = samples.at(-1)?.time ?? since;
        setMetrics({ ...answer, samples });
      } catch {}
      if (active) timer = setTimeout(load, interval);
    };
    load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);
  return metrics;
}
