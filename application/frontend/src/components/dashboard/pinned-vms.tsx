import { useHostMessages } from '@/lib/host-status';
import { osColor } from '@/lib/os-colors';
import { client } from '@/trpc-client';
import { formatDistanceToNowStrict } from 'date-fns';
import { Pin } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { OsBadge } from './os-badge';
import { History } from './history';

type PinnedVm = Awaited<ReturnType<typeof client.vm.listPinned.query>>[number];
type VmSample = Awaited<
  ReturnType<typeof client.vm.getMetricsHistory.query>
>[string][number];

const HOUR = 60 * 60 * 1000;
const gib = (x: number) => (x / 1024 ** 3).toFixed(1) + ' GiB';
const mbps = (bytesPerSecond: number) => (bytesPerSecond * 8) / 1e6;
const mbs = (bytesPerSecond: number) => bytesPerSecond / 1e6;

// The pinned VMs, asked again every 30 seconds.
function usePinnedVms() {
  const [vms, setVms] = useState<PinnedVm[] | null>(null);
  useEffect(() => {
    const load = () =>
      client.vm.listPinned.query().then(setVms, () => setVms([]));
    load();
    const timer = setInterval(load, 30 * 1000);
    return () => clearInterval(timer);
  }, []);
  return vms;
}

// The samples of the last hour of the given running VMs, only new ones
// asked for every few seconds.
function useVmMetrics(names: string[]) {
  const [history, setHistory] = useState<Record<string, VmSample[]>>({});
  const key = names.join('\n');
  useEffect(() => {
    if (names.length === 0) return;
    let active = true;
    let since = 0;
    let data: Record<string, VmSample[]> = {};
    const load = async () => {
      try {
        const answer = await client.vm.getMetricsHistory.query({
          names: JSON.stringify(names),
          since,
        });
        if (!active) return;
        const limit = Date.now() - HOUR;
        data = Object.fromEntries(
          names.map((name) => [
            name,
            [...(data[name] ?? []), ...(answer[name] ?? [])].filter(
              (x) => x.time > limit
            ),
          ])
        );
        since = Math.max(
          since,
          ...Object.values(data).map((x) => x.at(-1)?.time ?? 0)
        );
        setHistory(data);
      } catch {}
    };
    load();
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [key]);
  return history;
}

async function openConsole(name: string) {
  const token = await client.vm.getVncToken.query({ name });
  window.open('/novnc/vnc.html?path=websockify/' + token + '&autoconnect=1');
}

type State = {
  word: string;
  tone: 'ok' | 'warn' | 'bad' | 'off';
  mark: string;
};

function stateOf(vm: PinnedVm, crashed: Set<string>): State {
  if (crashed.has(vm.name))
    return { word: 'Crashed', tone: 'bad', mark: 'dash-cross' };
  if (vm.state === 'running')
    return { word: 'Running', tone: 'ok', mark: 'dash-dot' };
  if (vm.state === 'paused')
    return { word: 'Paused', tone: 'warn', mark: 'dash-pause' };
  return { word: 'Off', tone: 'off', mark: 'dash-ring' };
}
const toneColor = {
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  bad: 'var(--bad)',
  off: 'var(--dash-mute)',
};

// The pinned VMs: important ones as big cards, the others in a list.
export function PinnedVms() {
  const vms = usePinnedVms();
  const messages = useHostMessages();
  const crashed = new Set(
    (messages ?? [])
      .filter((x) => x.kind === 'vm-crashed')
      .map((x) => x.id.replace(/^vm-crashed:/, ''))
  );
  const important = (vms ?? []).filter((x) => x.pin === 'important');
  const others = (vms ?? []).filter((x) => x.pin !== 'important');
  const history = useVmMetrics(
    important.filter((x) => x.state === 'running').map((x) => x.name)
  );

  if (vms === null) return null;
  if (vms.length === 0)
    return (
      <section className="dash-card" aria-labelledby="pinned-empty">
        <h2 id="pinned-empty" className="dash-metric__title">
          Pinned VMs
        </h2>
        <p className="dash-label">
          Pin the VMs that matter most on their page, with the{' '}
          <Pin className="inline h-3.5 w-3.5" /> menu next to Backup: in this
          list, or in full with their screen and measurements.
        </p>
        <Link to="/vm" className="dash-label underline">
          Go to the VMs
        </Link>
      </section>
    );

  return (
    <>
      {important.map((vm) => (
        <VmCard
          key={vm.name}
          vm={vm}
          state={stateOf(vm, crashed)}
          samples={history[vm.name] ?? []}
        />
      ))}
      {others.length > 0 && (
        <section className="dash-card" aria-labelledby="pinned-list">
          <div className="flex items-center justify-between gap-2">
            <h2 id="pinned-list" className="dash-metric__title">
              Pinned
            </h2>
            <span className="dash-label">
              {others.filter((x) => x.state === 'running').length} of{' '}
              {others.length} running
            </span>
          </div>
          <ul className="dash-list">
            {others.map((vm) => {
              const state = stateOf(vm, crashed);
              return (
                <li key={vm.name}>
                  <OsBadge os={vm.osId} size={24} />
                  <Link
                    to={`/vm/show/${encodeURIComponent(vm.name)}`}
                    className="truncate hover:underline"
                  >
                    {vm.title || vm.name}
                  </Link>
                  <span
                    className="dash-label flex items-center gap-1.5"
                    style={{ color: toneColor[state.tone] }}
                  >
                    <span className={state.mark} />
                    {state.word}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

// The current screen of a running VM, asked again every 10 seconds while
// it is shown.
function LiveScreen({ vm }: { vm: PinnedVm }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [image, setImage] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let active = true;
    const load = async () => {
      // Hidden on narrow cards, then not worth the request.
      if (!ref.current || getComputedStyle(ref.current).display === 'none')
        return;
      try {
        const data = await client.vm.screenshot.query({ name: vm.name });
        if (!active) return;
        setImage(data);
        setAt(Date.now());
      } catch {}
    };
    load();
    const timer = setInterval(() => {
      setNow(Date.now());
      load();
    }, 10 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [vm.name]);
  return (
    <button
      ref={ref}
      type="button"
      className="dash-vm__live"
      onClick={() => openConsole(vm.name)}
      aria-label={`Open the console of ${vm.name}`}
    >
      <span className="dash-vm__screen">
        {image ? (
          <img src={image} alt={`Current screen of ${vm.name}`} />
        ) : (
          <span className="dash-label">Loading the screen…</span>
        )}
      </span>
      <span className="dash-label flex justify-between">
        <span>Live screen</span>
        {at && <span>{Math.max(0, Math.round((now - at) / 1000))} s ago</span>}
      </span>
    </button>
  );
}

function VmCard({
  vm,
  state,
  samples,
}: {
  vm: PinnedVm;
  state: State;
  samples: VmSample[];
}) {
  const running = vm.state === 'running';
  const last = samples.at(-1);
  const metrics = [
    {
      key: 'cpu',
      label: 'CPU',
      value: last ? `${Math.round(last.cpu)} %` : '–',
      values: samples.map((x) => x.cpu),
      max: 100,
      format: (x: number) => `${Math.round(x)} %`,
    },
    {
      key: 'ram',
      label: 'Memory',
      value: last ? gib(last.memory) : '–',
      values: samples.map((x) => x.memory),
      max: vm.memory,
      format: gib,
    },
    {
      key: 'disk',
      label: 'Disk',
      value: last
        ? `${mbs(last.diskRead + last.diskWrite).toFixed(1)} MB/s`
        : '–',
      values: samples.map((x) => mbs(x.diskRead + x.diskWrite)),
      max: undefined,
      format: (x: number) => `${x.toFixed(1)} MB/s`,
    },
    {
      key: 'net',
      label: 'Network',
      value: last ? `${mbps(last.netRx + last.netTx).toFixed(1)} Mbit/s` : '–',
      values: samples.map((x) => mbps(x.netRx + x.netTx)),
      max: undefined,
      format: (x: number) => `${x.toFixed(1)} Mbit/s`,
    },
  ];
  const since = vm.stateSince ? formatDistanceToNowStrict(vm.stateSince) : null;
  return (
    <section
      className="dash-card dash-vm"
      aria-labelledby={`vm-${vm.name}`}
      style={{ '--os': osColor(vm.osId) } as CSSProperties}
    >
      <div className="dash-vm__top">
        <OsBadge os={vm.osId} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3
              id={`vm-${vm.name}`}
              className="truncate text-[17px] font-semibold"
            >
              <Link
                to={`/vm/show/${encodeURIComponent(vm.name)}`}
                className="hover:underline"
              >
                {vm.title || vm.name}
              </Link>
            </h3>
            <span
              className="dash-pill"
              data-tone={state.tone === 'off' ? 'neutral' : state.tone}
            >
              <span className={state.mark} />
              {state.word}
            </span>
          </div>
          <p className="dash-label dash-mono mt-1 truncate">
            {[
              vm.ips[0],
              since &&
                (running
                  ? `up ${since}`
                  : `${state.word.toLowerCase()} for ${since}`),
            ]
              .filter(Boolean)
              .join(' · ') || ' '}
          </p>
        </div>
      </div>
      <div className="dash-vm__body">
        {running && <LiveScreen vm={vm} />}
        <div className="dash-vm__mini">
          {metrics.map((m) => (
            <div
              key={m.key}
              style={{ '--m': `var(--${m.key})` } as CSSProperties}
            >
              <span className="dash-label">{m.label}</span>
              <span
                className="dash-mono font-semibold"
                style={{ color: `var(--${m.key}-ink)` }}
              >
                {m.value}
              </span>
              <History
                series={[
                  { name: m.label, values: m.values, color: `var(--${m.key})` },
                ]}
                times={samples.map((x) => x.time)}
                max={m.max}
                format={m.format}
                height={32}
                scale={false}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="dash-row dash-label items-center">
        <span>
          {vm.vcpus} vCPU · {gib(vm.memory)}
          {' · '}
          {vm.lastBackup
            ? `last backup ${formatDistanceToNowStrict(vm.lastBackup.time, { addSuffix: true })}`
            : 'no backup yet'}
        </span>
        <span className="flex gap-2">
          {running && (
            <button
              type="button"
              className="dash-btn"
              onClick={() => openConsole(vm.name)}
            >
              Console
            </button>
          )}
          <Link
            className="dash-btn"
            to={`/vm/show/${encodeURIComponent(vm.name)}`}
          >
            Open
          </Link>
        </span>
      </div>
    </section>
  );
}
