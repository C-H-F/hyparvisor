import { hostStatus, useHostMessages } from '@/lib/host-status';
import { client } from '@/trpc-client';
import { LifeBuoy, PackageOpen, Power, RotateCcw } from 'lucide-react';
import { useBootState } from '@/lib/boot-state';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PowerDialog, { type PowerAction } from './power-dialog';
import './host-panel.css';

// Logo, host name, status and the most important actions of the host. The
// panel shimmers in the color of the host status.
export default function HostPanel() {
  const messages = useHostMessages();
  const status = hostStatus(messages);
  const [hostname, setHostname] = useState<string | null>(null);
  const [powerAction, setPowerAction] = useState<PowerAction | null>(null);

  useEffect(() => {
    client.system.getHostInfo
      .query()
      .then((x) => setHostname(x.hostname))
      .catch(() => {});
  }, []);

  const errors = messages?.filter((x) => x.severity === 'error') ?? [];
  const statusText =
    status === null
      ? 'Checking status…'
      : status === 'ok'
        ? 'Everything is fine'
        : status === 'critical'
          ? errors[0].title +
            (errors.length > 1 ? ` (+${errors.length - 1})` : '')
          : messages!.length === 1
            ? messages![0].title
            : `${messages!.length} notices`;
  const updatesAvailable = messages?.some((x) => x.kind === 'updates') ?? false;
  // From a boot snapshot, updates are paused until the main system is
  // repaired.
  const inSnapshot = !!useBootState()?.snapshot;

  return (
    <header
      className="host-panel h-44 w-full shrink-0"
      data-status={status ?? 'loading'}
    >
      <div className="host-panel__layer host-panel__grid" />
      <div className="host-panel__glow" />
      <div className="host-panel__layer host-panel__lit">
        <div className="host-panel__combs" />
      </div>
      <div className="host-panel__layer host-panel__shimmer" />

      <div className="relative flex h-full flex-col justify-between p-4">
        <div className="flex items-center gap-3">
          <Link to="/" className="host-panel__plate-wrap" title="Dashboard">
            <span className="host-panel__plate">
              <img src="/hyparvisor.svg" alt="Hyparvisor dashboard" />
            </span>
          </Link>
          <div className="min-w-0">
            <p
              className="host-panel__name truncate text-lg font-semibold leading-tight"
              title={hostname ?? undefined}
            >
              {hostname ?? '…'}
            </p>
            <p
              className="host-panel__status mt-1 flex items-center gap-1.5 text-xs"
              role="status"
            >
              <span className="host-panel__dot" aria-hidden="true" />
              <span className="truncate" title={statusText}>
                {statusText}
              </span>
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-1.5">
          {inSnapshot ? (
            <Link
              to="/system/recovery"
              className="hex-button"
              data-accent="magenta"
              data-highlight="true"
              title="Repair the main system"
              aria-label="Repair the main system"
            >
              <LifeBuoy className="relative h-4 w-4" />
            </Link>
          ) : (
            updatesAvailable && (
              <Link
                to="/system/update"
                className="hex-button"
                data-accent="cyan"
                data-highlight="true"
                title="Updates available"
                aria-label="Updates available"
              >
                <PackageOpen className="relative h-4 w-4" />
              </Link>
            )
          )}
          <button
            type="button"
            className="hex-button"
            data-accent="yellow"
            data-highlight={messages?.some((x) => x.kind === 'reboot') ?? false}
            title="Restart host"
            aria-label="Restart host"
            onClick={() => setPowerAction('reboot')}
          >
            <RotateCcw className="relative h-4 w-4" />
          </button>
          <button
            type="button"
            className="hex-button"
            data-accent="magenta"
            title="Power off host"
            aria-label="Power off host"
            onClick={() => setPowerAction('poweroff')}
          >
            <Power className="relative h-4 w-4" />
          </button>
        </div>
      </div>
      <PowerDialog
        action={powerAction}
        hostname={hostname}
        onClose={() => setPowerAction(null)}
      />
    </header>
  );
}
