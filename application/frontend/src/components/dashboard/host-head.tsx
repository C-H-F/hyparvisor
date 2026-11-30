import {
  type HostMessage,
  hostStatus,
  useHostMessages,
} from '@/lib/host-status';
import { client } from '@/trpc-client';
import { formatDistanceToNowStrict } from 'date-fns';
import bytes from 'bytes-iec';
import { useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { osColor } from '@/lib/os-colors';
import { OsBadge } from './os-badge';
import { NEW_VERSION_KIND } from '@/lib/new-version';

type HostInfo = Awaited<ReturnType<typeof client.system.getHostInfo.query>>;
type About = Awaited<ReturnType<typeof client.host.getAbout.query>>;
type Vm = Awaited<ReturnType<typeof client.vm.list.query>>[number];

type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

// The short word of a message on the dashboard.
const todoLabels: Record<string, string> = {
  updates: 'Update',
  [NEW_VERSION_KIND]: 'Reload',
  'app-updates': 'Hyparvisor',
  'update-failed': 'Update',
  reboot: 'Restart',
  'boot-fallback': 'Recovery',
  disk: 'Space',
  storage: 'Storage',
  'vm-crashed': 'Crashed',
};

function toneOf(message: HostMessage): Tone {
  if (message.severity === 'error') return 'bad';
  if (message.severity === 'warning') return 'warn';
  return 'neutral';
}

// "4 d 6 h", "3 h 12 min"
function runningFor(since: number, now: number) {
  const minutes = Math.floor((now - since) / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes % 60} min`;
  return `${minutes} min`;
}

// The host at the top of the dashboard: name, state, addresses and the most
// important facts, and next to it what needs to be done.
export function HostHead() {
  const messages = useHostMessages();
  const status = hostStatus(messages);
  const [info, setInfo] = useState<HostInfo | null>(null);
  const [about, setAbout] = useState<About | null>(null);
  const [vms, setVms] = useState<Vm[] | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    client.system.getHostInfo.query().then(setInfo, () => {});
    client.host.getAbout.query().then(setAbout, () => {});
    client.vm.list.query().then(setVms, () => setVms([]));
    const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // IPv4 before IPv6.
  const ips = [...(info?.ips ?? [])].sort(
    (a, b) => +a.includes(':') - +b.includes(':')
  );
  const running = vms?.filter((x) => x.state === 'running').length ?? 0;
  const statusPill =
    status === null ? null : status === 'ok' ? (
      <span className="dash-pill" data-tone="ok">
        <span className="dash-dot" />
        Everything is fine
      </span>
    ) : (
      <span
        className="dash-pill"
        data-tone={status === 'critical' ? 'bad' : 'warn'}
      >
        <span className="dash-dot" />
        Needs attention
      </span>
    );

  return (
    <section
      className="dash-card dash-full host-head"
      aria-labelledby="host-name"
      style={{ '--os': osColor(about?.os.id) } as CSSProperties}
    >
      <svg className="host-head__honey" aria-hidden="true">
        <defs>
          <pattern
            id="host-head-honey"
            width="20.78"
            height="36"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M10.39 0L20.78 6V18L10.39 24L0 18V6Z M10.39 24V36"
              fill="none"
              stroke="var(--dash-hexline)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#host-head-honey)" />
      </svg>

      <div className="host-head__info flex min-w-0 flex-col gap-4">
        <div className="flex items-center gap-4">
          <OsBadge os={about?.os.id} name={about?.os.name} size={64} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 id="host-name" className="host-head__name break-all">
                {info?.hostname ?? '…'}
              </h1>
              {statusPill}
            </div>
            <p className="dash-label mt-1.5">
              {about
                ? `${about.os.name} · running for ${runningFor(about.bootTime, now)}`
                : '…'}
            </p>
          </div>
        </div>

        <div className="host-head__chips" aria-label="Addresses">
          {ips.map((ip) => (
            <span key={ip} className="host-head__chip dash-mono">
              <b>{ip.includes(':') ? 'IPV6' : 'IPV4'}</b>
              {ip}
            </span>
          ))}
          <span className="host-head__chip dash-mono">
            <b>WEB</b>
            {window.location.origin}
          </span>
        </div>

        <dl className="host-head__facts">
          <div>
            <dt>CPU</dt>
            <dd title={about?.cpuModel}>
              {about
                ? `${about.cpuModel.replace(/\s+\d+-Core Processor$/, '')} · ${about.cpuCount} threads`
                : '…'}
            </dd>
          </div>
          <div>
            <dt>Memory</dt>
            <dd>
              {about
                ? bytes.format(about.totalMemory, {
                    mode: 'binary',
                    unitSeparator: ' ',
                    decimalPlaces: 1,
                  })
                : '…'}
            </dd>
          </div>
          <div>
            <dt>VMs</dt>
            <dd>{vms ? `${running} running · ${vms.length} total` : '…'}</dd>
          </div>
          <div>
            <dt>Hyparvisor</dt>
            <dd className="dash-mono">
              {about ? (about.version ?? 'not packaged') : '…'}
            </dd>
          </div>
          <div>
            <dt>Kernel</dt>
            <dd className="dash-mono">{about?.kernel ?? '…'}</dd>
          </div>
          <div>
            <dt>Acceleration</dt>
            <dd>{about ? (about.kvm ? 'KVM' : 'None, emulated') : '…'}</dd>
          </div>
        </dl>
      </div>

      <div className="host-head__todo" aria-labelledby="host-todo">
        <span id="host-todo" className="dash-label">
          To do
        </span>
        <div className="host-head__todos">
          {messages === null ? (
            <span className="dash-label">Checking…</span>
          ) : messages.length === 0 ? (
            <span className="host-head__todo-item">
              <span className="dash-pill" data-tone="ok">
                <span className="dash-dot" />
                Done
              </span>
              <span className="flex-1">Nothing to do right now.</span>
            </span>
          ) : (
            messages.map((message) => {
              const content = (
                <>
                  <span className="dash-pill px-2" data-tone={toneOf(message)}>
                    {todoLabels[message.kind] ?? 'Notice'}
                  </span>
                  <span
                    className="min-w-0 flex-1 truncate"
                    title={message.text}
                  >
                    {message.title}
                  </span>
                  {message.time !== null && (
                    <span className="dash-label shrink-0">
                      {formatDistanceToNowStrict(message.time, {
                        addSuffix: true,
                      })}
                    </span>
                  )}
                </>
              );
              if (message.kind === NEW_VERSION_KIND)
                return (
                  <button
                    key={message.id}
                    type="button"
                    onClick={() => window.location.reload()}
                    className="host-head__todo-item w-full text-left"
                  >
                    {content}
                  </button>
                );
              return message.link ? (
                <Link
                  key={message.id}
                  to={message.link}
                  className="host-head__todo-item"
                >
                  {content}
                </Link>
              ) : (
                <span key={message.id} className="host-head__todo-item">
                  {content}
                </span>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
