import type { HostMetrics } from '@/lib/host-metrics';
import { client } from '@/trpc-client';
import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { OsBadge } from './os-badge';

type Allocation = Awaited<ReturnType<typeof client.vm.getAllocation.query>>;
type VmEvent = Awaited<ReturnType<typeof client.vm.listEvents.query>>[number];

const gib = (x: number) => (x / 1024 ** 3).toFixed(1);
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

// What the running VMs were given of the host: does another VM fit?
export function AllocationTile({ metrics }: { metrics: HostMetrics | null }) {
  const [allocation, setAllocation] = useState<Allocation | null>(null);
  useEffect(() => {
    const load = () =>
      client.vm.getAllocation.query().then(setAllocation, () => {});
    load();
    const timer = setInterval(load, 30 * 1000);
    return () => clearInterval(timer);
  }, []);
  const threads = metrics?.threads.length ?? 0;
  const total = metrics?.memTotal ?? 0;
  if (!allocation || !threads || !total) return null;
  const share = allocation.vcpus / threads;
  const memoryPercent = Math.round((allocation.memory / total) * 100);
  // What is left after the VMs and what the host itself uses.
  const hostUse = Math.max(
    0,
    (metrics?.samples.at(-1)?.memUsed ?? 0) -
      (metrics?.samples.at(-1)?.memVms ?? 0)
  );
  const left = Math.max(0, total - allocation.memory - hostUse);
  return (
    <section className="dash-card" aria-labelledby="allocation">
      <div className="flex items-center justify-between gap-2">
        <h2 id="allocation" className="dash-metric__title">
          Given to VMs
        </h2>
        <span className="dash-label">{allocation.running} running</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="dash-row">
          <span>vCPUs</span>
          <span className="dash-mono" style={{ color: 'var(--cpu-ink)' }}>
            {allocation.vcpus}{' '}
            <span className="dash-label">
              on {threads} threads · {share.toFixed(2)}×
            </span>
          </span>
        </div>
        <div className="dash-bar">
          <span
            style={{
              width: `${Math.min(100, share * 100)}%`,
              background: share > 1 ? 'var(--warn)' : 'var(--cpu)',
            }}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="dash-row">
          <span>Memory</span>
          <span className="dash-mono" style={{ color: 'var(--ram-ink)' }}>
            {gib(allocation.memory)} GiB{' '}
            <span className="dash-label">
              of {gib(total)} · {memoryPercent} %
            </span>
          </span>
        </div>
        <div className="dash-bar">
          <span
            style={{
              width: `${Math.min(100, memoryPercent)}%`,
              background: memoryPercent >= 90 ? 'var(--warn)' : 'var(--ram)',
            }}
          />
        </div>
      </div>
      <p className="dash-label m-0">
        {left >= 512 * 1024 ** 2
          ? `Room for another VM with up to ${gib(left)} GiB.`
          : 'No memory left for another VM.'}{' '}
        {share > 1
          ? `VMs share the threads; that is fine while the load stays below ${threads}.`
          : 'Every vCPU has a thread of its own.'}
      </p>
    </section>
  );
}

const words: Record<string, string> = {
  running: 'started',
  'shut off': 'stopped',
  paused: 'paused',
};

// What happened to the VMs today.
export function TodayTile() {
  const [events, setEvents] = useState<VmEvent[] | null>(null);
  useEffect(() => {
    const load = () => {
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      client.vm.listEvents
        .query({ since: midnight.getTime() })
        .then(setEvents, () => setEvents([]));
    };
    load();
    const timer = setInterval(load, 30 * 1000);
    return () => clearInterval(timer);
  }, []);
  if (events === null) return null;
  return (
    <section className="dash-card" aria-labelledby="today">
      <h2 id="today" className="dash-metric__title">
        Today
      </h2>
      {events.length === 0 ? (
        <p className="dash-label m-0">Nothing happened to the VMs today.</p>
      ) : (
        <ul className="dash-feed">
          {events.slice(0, 8).map((event) => (
            <li key={`${event.time}-${event.vm}-${event.action}`}>
              <span className="dash-label dash-mono">
                {timeFormat.format(event.time)}
              </span>
              <OsBadge os={event.osId} size={18} />
              <span className="min-w-0">
                <Link
                  to={`/vm/show/${encodeURIComponent(event.vm)}`}
                  className="hover:underline"
                >
                  {event.vm}
                </Link>{' '}
                {event.action === 'backup'
                  ? `backed up · ${gib(event.value)} GiB`
                  : (words[event.action] ?? event.action)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
