import { Button } from '@/components/shadcn/ui/button';
import { useBootState } from '@/lib/boot-state';
import { useHostMessages, useHostStore, useUpdates } from '@/lib/host-status';
import { unprefix } from '@/lib/utils';
import { client } from '@/trpc-client';
import { formatDistanceToNow } from 'date-fns';
import {
  ArrowRight,
  LayoutGrid,
  LifeBuoy,
  Loader2,
  PackageOpen,
  RefreshCw,
  TerminalSquare,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Hint, Pill, StatusCard } from './parts';

type RecoverySummary = Awaited<
  ReturnType<typeof client.host.getRecoverySummary.query>
>;
type Feature = Awaited<ReturnType<typeof client.system.getFeatures.query>>[0];
type UserSummary = Awaited<
  ReturnType<typeof client.host.listUsers.query>
>[number];

const dateFormat = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeStyle: 'short',
});
const ago = (time: number) => formatDistanceToNow(time, { addSuffix: true });

// "Firefox on Linux" from a user agent string.
function describeAgent(agent: string) {
  const browsers: [RegExp, string][] = [
    [/Edg\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/Firefox\//, 'Firefox'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ];
  const systems: [RegExp, string][] = [
    [/Android/, 'Android'],
    [/iPhone|iPad/, 'iOS'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'macOS'],
    [/Linux/, 'Linux'],
  ];
  const browser = browsers.find(([pattern]) => pattern.test(agent))?.[1];
  const system = systems.find(([pattern]) => pattern.test(agent))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? 'another client';
}

function ButtonLink({ to, children }: { to: string; children: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <Link to={to}>{children}</Link>
    </Button>
  );
}

// The sub pages of the system with their state and the next step.
export function Maintenance() {
  return (
    <section aria-labelledby="maintenance" className="flex flex-col gap-3">
      <h2 id="maintenance" className="text-base font-semibold">
        Maintenance
      </h2>
      <div className="grid gap-3 xl:grid-cols-2">
        <UpdateCard />
        <RecoveryCard />
        <FeaturesCard />
        <UsersCard />
      </div>
      <Link
        to="/system/terminal"
        className="group flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-5 py-3.5 text-sm hover:bg-accent"
      >
        <TerminalSquare className="h-4 w-4 text-muted-foreground" />
        <span className="font-semibold">Terminal</span>
        <span className="text-muted-foreground">
          A shell on the host, as the user hyparvisor.
        </span>
        <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </section>
  );
}

function UpdateCard() {
  const { packages, checking, check } = useUpdates();
  const checkedAt = useHostStore((x) => x.updatesAt);
  const inSnapshot = !!useBootState()?.snapshot;
  const count = packages?.length ?? 0;
  const names = packages?.slice(0, 4).map((x) => x.name) ?? [];
  return (
    <StatusCard
      icon={PackageOpen}
      title="Update"
      highlight={count > 0 && !inSnapshot}
      state={
        packages === null ? (
          <Pill tone="neutral">Checking…</Pill>
        ) : count > 0 ? (
          <Pill tone="attention">{count} available</Pill>
        ) : (
          <Pill tone="ok" dot>
            Up to date
          </Pill>
        )
      }
      actions={
        <>
          {count > 0 && !inSnapshot && (
            <Button asChild size="sm">
              <Link to="/system/update">Review and update</Link>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={checking}
            onClick={() => check()}
          >
            {checking ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-2 h-4 w-4" />
            )}
            Check now
          </Button>
        </>
      }
    >
      <p>
        {packages === null
          ? 'Asking the package mirrors…'
          : count === 0
            ? 'All packages are up to date.'
            : names.join(', ') +
              (count > names.length
                ? ` and ${count - names.length} more.`
                : '.')}
      </p>
      {inSnapshot ? (
        <Hint>Paused while the host runs from a boot snapshot.</Hint>
      ) : (
        checkedAt > 0 && (
          <Hint>Checked {ago(checkedAt)}, again every 15 minutes.</Hint>
        )
      )}
    </StatusCard>
  );
}

// Shared by the recovery card and the facts about the host, loaded once per
// visit of the page.
let recoverySummary: Promise<RecoverySummary | null> | null = null;
let recoverySummaryAt = 0;
export function useRecoverySummary() {
  const [summary, setSummary] = useState<RecoverySummary | null>(null);
  useEffect(() => {
    if (!recoverySummary || Date.now() - recoverySummaryAt > 10 * 1000) {
      recoverySummaryAt = Date.now();
      recoverySummary = client.host.getRecoverySummary
        .query()
        .catch(() => null);
    }
    let active = true;
    recoverySummary.then((x) => active && setSummary(x));
    return () => {
      active = false;
    };
  }, []);
  return summary;
}

function RecoveryCard() {
  const summary = useRecoverySummary();
  const failed =
    useHostMessages()?.some((x) => x.kind === 'update-failed') ?? false;
  const snapshots = summary?.snapshots;
  return (
    <StatusCard
      icon={LifeBuoy}
      title="Recovery"
      highlight={!!summary?.snapshot}
      state={
        !summary ? (
          <Pill tone="neutral">…</Pill>
        ) : summary.snapshot ? (
          <Pill tone="critical" dot>
            Boot snapshot
          </Pill>
        ) : (
          <Pill tone="ok" dot>
            Main system
          </Pill>
        )
      }
      actions={
        summary?.snapshot ? (
          <Button asChild size="sm">
            <Link to="/system/recovery">Repair the main system</Link>
          </Button>
        ) : (
          <ButtonLink to="/system/recovery">Open recovery</ButtonLink>
        )
      }
    >
      <p>
        {!summary
          ? 'Looking for boot snapshots…'
          : summary.snapshot
            ? `The host runs from the snapshot of ${
                summary.snapshotTime
                  ? dateFormat.format(summary.snapshotTime)
                  : summary.snapshot
              }, because the main system did not boot.`
            : !snapshots
              ? 'No boot snapshots: the system is not on btrfs.'
              : snapshots.latest
                ? `Last snapshot ${dateFormat.format(snapshots.latest)}.`
                : 'No snapshot yet. The first update after a boot takes one.'}
      </p>
      {summary && (
        <Hint>
          {snapshots &&
            `${snapshots.count} ${snapshots.count === 1 ? 'snapshot' : 'snapshots'} kept · `}
          {failed
            ? 'The last update failed'
            : summary.lastUpgrade
              ? `Last system update ${ago(summary.lastUpgrade)}`
              : 'No system update yet'}
        </Hint>
      )}
    </StatusCard>
  );
}

const featureName = (x: Feature) => unprefix(x.pkgname, 'hyparvisor-feature-');

function FeaturesCard() {
  const [features, setFeatures] = useState<Feature[] | null>(null);
  useEffect(() => {
    client.system.getFeatures.query().then(setFeatures, () => setFeatures([]));
  }, []);
  const installed = features?.filter((x) => x.installed) ?? [];
  const missing = features?.filter((x) => !x.installed) ?? [];
  return (
    <StatusCard
      icon={LayoutGrid}
      title="Features"
      state={
        features && (
          <Pill tone="neutral">
            {installed.length} of {features.length} installed
          </Pill>
        )
      }
      actions={<ButtonLink to="/system/features">Manage features</ButtonLink>}
    >
      {!features ? (
        <p>Reading the features…</p>
      ) : installed.length === 0 ? (
        <p>No features installed.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {installed.map((x) => (
            <li key={x.pkgname}>
              <Pill tone="neutral" title={x.pkgdesc}>
                {featureName(x)}
              </Pill>
            </li>
          ))}
        </ul>
      )}
      {missing.length > 0 && (
        <Hint>
          Not installed: {missing.slice(0, 4).map(featureName).join(', ')}
          {missing.length > 4 && ` and ${missing.length - 4} more`}
        </Hint>
      )}
    </StatusCard>
  );
}

function UsersCard() {
  // null: still loading, false: only administrators see the other users.
  const [users, setUsers] = useState<UserSummary[] | null | false>(null);
  useEffect(() => {
    client.host.listUsers.query().then(setUsers, () => setUsers(false));
  }, []);
  return (
    <StatusCard
      icon={Users}
      title="Users"
      state={
        users && (
          <Pill tone="neutral">
            {users.length} {users.length === 1 ? 'user' : 'users'}
          </Pill>
        )
      }
      actions={<ButtonLink to="/system/users">Manage users</ButtonLink>}
    >
      {users === null ? (
        <p>Reading the users…</p>
      ) : users === false ? (
        <p>Only administrators see who else uses this host.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {users.map((user) => (
            <li key={user.email} className="flex justify-between gap-3">
              <span className="truncate">
                {user.email}
                {user.current && (
                  <span className="text-muted-foreground"> (you)</span>
                )}
              </span>
              <span
                className={
                  'shrink-0 text-right text-xs ' +
                  (user.sessions.length
                    ? 'text-cyan-700 dark:text-cyan-400'
                    : 'text-muted-foreground')
                }
                title={user.sessions
                  .map(
                    (x) =>
                      `${describeAgent(x.agent)}, since ${dateFormat.format(x.begin)}`
                  )
                  .join('\n')}
              >
                {user.sessions.length
                  ? `signed in · ${describeAgent(user.sessions[0].agent)}` +
                    (user.sessions.length > 1
                      ? ` +${user.sessions.length - 1}`
                      : '')
                  : user.lastLogin
                    ? `last login ${ago(user.lastLogin)}`
                    : 'never logged in'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </StatusCard>
  );
}
