import { useHostMessages } from '@/lib/host-status';
import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import { formatDistanceStrict } from 'date-fns';
import { AlertTriangle, Check, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pill } from './parts';
import { useRecoverySummary } from './maintenance';

type About = Awaited<ReturnType<typeof client.host.getAbout.query>>;

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

// Versions, hardware and what the host can do, next to the settings.
export function AboutHost() {
  const [about, setAbout] = useState<About | null>(null);
  const lastUpgrade = useRecoverySummary()?.lastUpgrade ?? null;
  const reboot = useHostMessages()?.find((x) => x.kind === 'reboot');
  useEffect(() => {
    client.host.getAbout.query().then(setAbout, () => {});
  }, []);
  const missing = about?.programs.filter((x) => !x.available) ?? [];

  return (
    <aside
      aria-labelledby="about"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-3"
    >
      <h2 id="about" className="text-base font-semibold">
        About this host
      </h2>

      {reboot && (
        <div className="flex gap-2.5 rounded-lg border border-yellow-300 bg-yellow-50 px-4 py-3 text-yellow-900 dark:border-yellow-500/40 dark:bg-yellow-500/10 dark:text-yellow-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="text-sm font-medium">{reboot.title}</p>
            <p className="mt-0.5 text-xs">
              {reboot.text ||
                'A new kernel is installed. VMs keep running until the restart.'}
            </p>
          </div>
        </div>
      )}

      <dl className="divide-y rounded-lg border bg-card px-4 py-1 text-sm">
        <Entry label="Hyparvisor">
          <span className="font-mono">
            {about ? (about.version ?? 'not packaged') : '…'}
          </span>
        </Entry>
        <Entry label="Kernel">
          <span className="font-mono">{about?.kernel ?? '…'}</span>
        </Entry>
        <Entry label="Running since">
          {about ? (
            <span title={new Date(about.bootTime).toLocaleString()}>
              {formatDistanceStrict(about.bootTime, Date.now())}
            </span>
          ) : (
            '…'
          )}
        </Entry>
        <Entry label="Last system update">
          {lastUpgrade
            ? dateFormat.format(lastUpgrade)
            : about
              ? 'None yet'
              : '…'}
        </Entry>
        <Entry label="CPU">
          {about ? (
            <span title={about.cpuModel}>
              {about.cpuCount} {about.cpuCount === 1 ? 'thread' : 'threads'},{' '}
              {about.cpuModel}
            </span>
          ) : (
            '…'
          )}
        </Entry>
        <Entry label="Memory">
          {about
            ? bytes.format(about.totalMemory, {
                mode: 'binary',
                unitSeparator: ' ',
                decimalPlaces: 1,
              })
            : '…'}
        </Entry>
      </dl>

      {about && (
        <div className="flex flex-col gap-2.5 rounded-lg border bg-card px-4 py-3.5 text-sm">
          <p className="font-medium">Virtualization</p>
          <div className="flex items-center justify-between gap-2">
            <span>Hardware acceleration</span>
            {about.kvm ? (
              <Pill tone="ok" dot>
                KVM
              </Pill>
            ) : (
              <Pill tone="attention">No KVM</Pill>
            )}
          </div>
          {!about.kvm && (
            <p className="text-xs text-muted-foreground">
              VMs run emulated by QEMU and are much slower. Turn on
              virtualization (VT-x or AMD-V) in the firmware of the host, or
              nested virtualization if the host is a VM itself.
            </p>
          )}

          <p className="mt-1.5 font-medium">Programs</p>
          <ul className="grid grid-cols-2 gap-1.5">
            {about.programs.map((x) => (
              <li
                key={x.command}
                className="flex min-w-0 items-center gap-1.5"
                title={x.available ? undefined : x.without}
              >
                {x.available ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-cyan-700 dark:text-cyan-400" />
                ) : (
                  <X className="h-3.5 w-3.5 shrink-0 text-yellow-700 dark:text-yellow-400" />
                )}
                <span className="truncate font-mono text-xs">{x.command}</span>
              </li>
            ))}
          </ul>
          {missing.length > 0 && (
            <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
              {missing.map((x) => (
                <li key={x.command}>
                  Without <span className="font-mono">{x.command}</span>:{' '}
                  {x.without}{' '}
                  <Link
                    to={`/system/features#${x.feature}`}
                    className="text-foreground underline underline-offset-2"
                  >
                    Install
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}

function Entry({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}
