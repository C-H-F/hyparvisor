import StandardLayout from '@/components/layout/standard-layout';
import PowerDialog, { type PowerAction } from '@/components/power-dialog';
import FileBrowser from '@/components/file-browser/file-browser';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';
import { Skeleton } from '@/components/shadcn/ui/skeleton';
import { useBootState } from '@/lib/boot-state';
import { client } from '@/trpc-client';
import {
  CheckCircle2Icon,
  FolderSearchIcon,
  LifeBuoyIcon,
  RotateCcwIcon,
  UndoIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

type RecoveryInfo = Awaited<
  ReturnType<typeof client.system.getRecoveryInfo.query>
>;
type FsEntry = Awaited<ReturnType<typeof client.file.ls.query>>[number];

const dateFormat = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const actionStyles: Record<string, string> = {
  upgraded: 'text-sky-500',
  installed: 'text-green-500',
  downgraded: 'text-yellow-500',
  reinstalled: 'text-muted-foreground',
  removed: 'text-red-500',
};

// Repairs the main system after the host started from a boot snapshot,
// usually because an update broke the main system.
export default function Recovery() {
  const state = useBootState();
  const [info, setInfo] = useState<RecoveryInfo | null>(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState<PowerAction | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [hostname, setHostname] = useState<string | null>(null);

  useEffect(() => {
    if (!state?.snapshot) return;
    client.system.getRecoveryInfo
      .query()
      .then(setInfo)
      .catch((exc) => setError(exc?.message ?? String(exc)));
    client.system.getHostInfo
      .query()
      .then((x) => setHostname(x.hostname))
      .catch(() => {});
  }, [state?.snapshot]);

  if (!state)
    return (
      <StandardLayout>
        <Skeleton className="m-5 h-40 max-w-3xl" />
      </StandardLayout>
    );

  if (!state.snapshot)
    return (
      <StandardLayout>
        <h1 className="mb-4 text-xl">Recovery</h1>
        <Alert className="max-w-3xl">
          <CheckCircle2Icon className="h-4 w-4 text-green-500" />
          <AlertTitle>The host runs from the main system</AlertTitle>
          <AlertDescription>
            There is nothing to repair. Before the first update after each boot,
            Hyparvisor takes a snapshot of the system. If an update ever breaks
            the main system, the host starts from that snapshot and this page
            helps to repair it.{' '}
            <Link to="/system/update" className="underline">
              Go to updates
            </Link>
          </AlertDescription>
        </Alert>
      </StandardLayout>
    );

  const since = state.snapshotTime
    ? dateFormat.format(state.snapshotTime)
    : state.snapshot;

  return (
    <StandardLayout>
      <h1 className="mb-4 text-xl">Recovery</h1>
      <div className="flex max-w-3xl flex-col gap-6">
        <Alert variant="destructive">
          <LifeBuoyIcon className="h-4 w-4" />
          <AlertTitle>The host runs from the snapshot of {since}</AlertTitle>
          <AlertDescription>
            The main system did not start, so the host started from the last
            snapshot that worked. Updates and features are paused until the main
            system is repaired.
          </AlertDescription>
        </Alert>

        <section>
          <h2 className="mb-2 font-medium">Changes since the snapshot</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            These packages changed in the main system after the snapshot was
            taken. One of them probably keeps it from starting.
          </p>
          {error ? (
            <p className="text-sm text-red-500">{error}</p>
          ) : !info ? (
            <Skeleton className="h-24" />
          ) : info.changes === null ? (
            <p className="text-sm text-muted-foreground">
              The package log of the main system could not be read.
            </p>
          ) : info.changes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No packages changed. The cause is probably something else, like
              hardware or a setting changed by hand.
            </p>
          ) : (
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <tbody>
                  {info.changes.map((x, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className={'px-3 py-1.5 ' + actionStyles[x.action]}>
                        {x.action}
                      </td>
                      <td className="px-3 py-1.5 font-medium">{x.name}</td>
                      <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">
                        {x.version}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-md border p-4">
            <h2 className="flex items-center gap-2 font-medium">
              <UndoIcon className="h-4 w-4" /> Use this snapshot
            </h2>
            <p className="flex-1 text-sm text-muted-foreground">
              Recommended. The main system is replaced by a copy of this
              snapshot, so the changes above are undone. The broken main system
              is kept to look for the cause.
            </p>
            <Button onClick={() => setAction('restore')}>
              Use snapshot as main system
            </Button>
          </div>
          <div className="flex flex-col gap-3 rounded-md border p-4">
            <h2 className="flex items-center gap-2 font-medium">
              <RotateCcwIcon className="h-4 w-4" /> Try the main system again
            </h2>
            <p className="flex-1 text-sm text-muted-foreground">
              If the main system only failed by chance, for example because many
              VMs started at once and Hyparvisor answered too late. If it fails
              again, the host comes back to this snapshot.
            </p>
            <Button variant="outline" onClick={() => setAction('retry')}>
              Restart with the main system
            </Button>
          </div>
        </section>

        <section>
          <Button
            variant="ghost"
            className="-ml-3"
            disabled={!info}
            onClick={() => setBrowsing(!browsing)}
          >
            <FolderSearchIcon className="mr-2 h-4 w-4" />
            {browsing ? 'Hide' : 'Browse'} the files of the main system
          </Button>
          {browsing && info && (
            <div className="mt-2">
              <p className="mb-2 text-sm text-muted-foreground">
                Read-only. Logs are in <code>/var/log</code>, the log of the
                last update in <code>/var/log/hyparvisor-update.log</code>. Some
                files can only be read by root.
              </p>
              <MainSystemBrowser root={info.mainSystem} />
            </div>
          )}
        </section>
      </div>
      <PowerDialog
        action={action}
        hostname={hostname}
        onClose={() => setAction(null)}
      />
    </StandardLayout>
  );
}

// The file browser, limited to the read-only mount of the main system.
function MainSystemBrowser({ root }: { root: string }) {
  const inside = (path: string) =>
    path === root || path.startsWith(root + '/') ? path : root;
  return (
    <FileBrowser
      defaultPath={root}
      ls={async (path: string): Promise<FsEntry[]> =>
        client.file.ls.query({ path: inside(path) })
      }
    />
  );
}
