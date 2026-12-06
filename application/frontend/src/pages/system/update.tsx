import StandardLayout from '@/components/layout/standard-layout';
import { Button } from '@/components/shadcn/ui/button';
import { Skeleton } from '@/components/shadcn/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/shadcn/ui/table';
import { useAsyncEffect } from '@/lib/react-utils';
import { useHostStore, useUpdates } from '@/lib/host-status';
import { useToast } from '@/components/shadcn/ui/use-toast';
import { cn } from '@/lib/shadcn-utils';
import { client } from '@/trpc-client';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  Loader2Icon,
  XCircleIcon,
  MonitorDownIcon,
  PackageCheckIcon,
  RefreshCwIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isScrolledToBottom, scrollToBottom } from '@/lib/utils';
import { isNewVersionInstalled } from '@/lib/new-version';

type State = 'idle' | 'checking' | 'updating' | 'done';
// How it ended: finished, failed, or it did not start at all.
type Outcome = 'finished' | 'failed' | 'not started';

// How long a started update may take to show up as running.
const START_GRACE = 15 * 1000;
// How often a running update checks whether it installed a new interface.
const VERSION_CHECK = 5 * 1000;

type LogPart = { log: string; next: number; reset: boolean };

// The log from byte start on. Hyparvisor before r520 returned only the
// text; while an update replaces it, this page may talk to it briefly.
async function readLog(start: number): Promise<LogPart> {
  const part: LogPart | string = await client.system.getUpdateStatus.query({
    start,
  });
  if (typeof part === 'string')
    return {
      log: part,
      next: start + new TextEncoder().encode(part).length,
      reset: false,
    };
  return part;
}

// An update started in this browser window keeps its log open, also on
// later visits, until "Back to updates".
const KEEP_LOG = 'hyparvisor-update-log';
function keepLog(keep: boolean) {
  try {
    if (keep) sessionStorage.setItem(KEEP_LOG, '1');
    else sessionStorage.removeItem(KEEP_LOG);
  } catch {}
}
function logKept() {
  try {
    return sessionStorage.getItem(KEEP_LOG) === '1';
  } catch {
    return false;
  }
}

export default function Update() {
  // The list is shared with the rest of the interface and checked by it.
  const updates = useUpdates();
  const packages = updates.packages ?? [];
  // An update runs or ran on this page: its log stays until "Back".
  const [run, setRun] = useState<'updating' | Outcome | null>(null);
  const state: State =
    run === 'updating'
      ? 'updating'
      : run
        ? 'done'
        : updates.checking || !updates.packages
          ? 'checking'
          : 'idle';
  const [updateLog, setUpdateLog] = useState('');
  // The update replaces Hyparvisor itself: this page is the old version.
  const [newVersion, setNewVersion] = useState(false);
  const { toast } = useToast();

  // An update is still running: follow its log. One started in this
  // window shows how it ended.
  // While Hyparvisor restarts after updating itself, an update started
  // here counts as running.
  useAsyncEffect(async () => {
    if (await client.system.isUpdating.query().catch(() => logKept())) {
      setRun('updating');
      await followUpdate(true);
    } else if (logKept()) {
      await showLastLog();
    }
  }, []);

  return (
    <StandardLayout>
      {(state === 'idle' || state === 'checking') && (
        <div>
          {state === 'idle' && updates.unreachable.length > 0 && (
            <UnreachableNotice servers={updates.unreachable} />
          )}
          {packages.length > 0 || state === 'checking' ? (
            <>
              <Button
                className={cn(
                  'absolute',
                  'top-10',
                  (packages.length === 0 || state === 'checking') && 'hidden'
                )}
                variant="ghost"
                onClick={startUpdate}
              >
                <MonitorDownIcon className="mr-3 h-6 w-6" />
                <span>Start update</span>
              </Button>
              <h2 className="mb-4 text-2xl">Updates</h2>
              <Table>
                <TableCaption>
                  {state === 'checking'
                    ? 'Checking for updates...'
                    : `Found ${packages.length} packages ready to update.`}
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Package</TableHead>
                    <TableHead className="w-36">Current Version</TableHead>
                    <TableHead className="w-36">Latest Version</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state == 'idle'
                    ? packages.map((pkg) => (
                        <TableRow key={pkg.name}>
                          <TableCell>
                            {pkg.repository === 'other' ? (
                              pkg.name
                            ) : (
                              <a
                                className="hover:underline"
                                target="_blank"
                                href={`https://archlinux.org/packages/${encodeURIComponent(
                                  pkg.repository
                                )}/x86_64/${encodeURIComponent(pkg.name)}`}
                                rel="noopener"
                              >
                                {pkg.name}{' '}
                                <ExternalLinkIcon className="inline-block h-3 w-3 opacity-25" />
                              </a>
                            )}
                          </TableCell>
                          <TableCell>{pkg.currentVersion}</TableCell>
                          <TableCell>{pkg.latestVersion}</TableCell>
                        </TableRow>
                      ))
                    : Array.from(Array(packages.length || 8).keys()).map(
                        (i) => (
                          <TableRow key={i}>
                            <TableCell>
                              <Skeleton
                                className="h-5"
                                style={{
                                  width:
                                    10 + Math.floor(Math.random() * 15) + 'ch',
                                }}
                              />
                            </TableCell>
                            <TableCell>
                              <Skeleton className="h-5 w-24" />
                            </TableCell>
                            <TableCell>
                              <Skeleton className="h-5 w-24" />
                            </TableCell>
                          </TableRow>
                        )
                      )}
                </TableBody>
              </Table>

              <div className="mt-10 flex gap-4">
                <Button onClick={checkForUpdates}>
                  <RefreshCwIcon className="mr-3" /> Check for updates
                </Button>
                <Button variant="link" onClick={showLastLog}>
                  Show the last update log
                </Button>
                <span className="flex-grow"></span>

                <Button
                  disabled={packages.length <= 0 || state === 'checking'}
                  onClick={startUpdate}
                >
                  <MonitorDownIcon className="mr-3" /> Start update now
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center">
              <PackageCheckIcon className="h-40 w-40 opacity-25" />
              <p className="text-center text-3xl opacity-25">
                Your system is up to date!
              </p>
              <Button onClick={checkForUpdates} className="mt-10">
                <RefreshCwIcon className="mr-3" /> Check again
              </Button>
              <Button variant="link" className="mt-2" onClick={showLastLog}>
                Show the last update log
              </Button>
            </div>
          )}
        </div>
      )}
      {(state === 'updating' || state === 'done') && (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {run === 'updating' ? (
              <>
                <Loader2Icon className="animate-spin opacity-50" />
                <p>Updating system…</p>
              </>
            ) : run === 'finished' ? (
              <>
                <CheckCircle2Icon className="text-cyan-700 dark:text-cyan-400" />
                <p>Update finished.</p>
              </>
            ) : (
              <>
                <XCircleIcon className="text-fuchsia-700 dark:text-fuchsia-400" />
                <p>
                  {run === 'failed'
                    ? 'The update failed. The log below shows why.'
                    : 'The update did not start. Another package manager may be running.'}
                </p>
              </>
            )}
            {run === 'finished' && newVersion && (
              <Button
                size="sm"
                className="ml-auto"
                onClick={() => window.location.reload()}
              >
                Load the new version of Hyparvisor
              </Button>
            )}
            {run !== 'updating' && (
              <Button
                variant="outline"
                size="sm"
                className={cn(!(run === 'finished' && newVersion) && 'ml-auto')}
                onClick={() => {
                  keepLog(false);
                  setRun(null);
                }}
              >
                Back to updates
              </Button>
            )}
          </div>
          <pre className="m-5 whitespace-pre-wrap bg-gray-200 p-5 font-mono dark:bg-gray-800">
            {updateLog}{' '}
          </pre>
        </div>
      )}
    </StandardLayout>
  );

  async function checkForUpdates() {
    await updates.check();
  }
  async function startUpdate() {
    setUpdateLog('');
    setNewVersion(packages.some((x) => x.name === 'hyparvisor'));
    setRun('updating');
    keepLog(true);
    try {
      await client.system.update.mutate();
    } catch (exc) {
      keepLog(false);
      setRun(null);
      toast({
        variant: 'destructive',
        title: 'Could not start the update',
        description: (exc as { message?: string })?.message ?? String(exc),
        duration: 10000,
      });
      return;
    }
    await followUpdate(false);
  }

  // The log of the last update and how it ended.
  async function showLastLog() {
    let log = '';
    try {
      log = (await readLog(0)).log;
    } catch (exc) {
      toast({
        variant: 'destructive',
        title: 'Could not read the update log',
        description: (exc as { message?: string })?.message ?? String(exc),
      });
      return;
    }
    if (!log) {
      keepLog(false);
      toast({ title: 'There is no update log yet.' });
      return;
    }
    // Whether it failed comes with the messages of the host.
    await useHostStore.getState().loadMessages();
    setUpdateLog(log);
    setRun(failedLast() ? 'failed' : 'finished');
  }

  function failedLast() {
    return (useHostStore.getState().messages ?? []).some(
      (x) => x.kind === 'update-failed'
    );
  }

  // Shows the log while the update runs. A just started update may need a
  // moment to show up as running; one that was running already counts as
  // seen. Ends with how it went, and refreshes the updates and the notices.
  async function followUpdate(seen: boolean) {
    const started = Date.now();
    let offset = 0;
    let versionChecked = started;
    for (;;) {
      // The update installed a new Hyparvisor: this page is the old one and
      // may not understand the new backend. The new page goes on with the
      // log, as the update was started in this window.
      if (Date.now() - versionChecked > VERSION_CHECK) {
        versionChecked = Date.now();
        if (await isNewVersionInstalled()) {
          keepLog(true);
          window.location.reload();
          return;
        }
      }
      const running = await client.system.isUpdating.query().catch(() => true);
      if (running) seen = true;
      // The backend holds back the log of the update before, until the
      // running one has emptied the file.
      if (seen) {
        const part = await readLog(offset).catch(() => null);
        if (part && (part.log || part.reset)) {
          offset = part.next;
          // Follow the log, unless the user scrolled up to read.
          const atBottom = isScrolledToBottom();
          setUpdateLog((prevLog) =>
            part.reset ? part.log : prevLog + part.log
          );
          if (atBottom) setTimeout(() => scrollToBottom('bottom'), 0);
        }
      }
      if (!running && (seen || Date.now() - started > START_GRACE)) break;
      await new Promise((cb) => setTimeout(cb, 1000));
    }
    // Also clears the update notice in the header.
    await updates.check();
    setRun(!seen ? 'not started' : failedLast() ? 'failed' : 'finished');
  }
}

// The update server of Hyparvisor did not answer: the list and the update
// go on without it.
function UnreachableNotice({ servers }: { servers: string[] }) {
  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-lg bg-yellow-100 p-4 text-sm text-yellow-900 dark:bg-yellow-500/15 dark:text-yellow-300"
    >
      <AlertTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-medium">
          The update server of Hyparvisor cannot be reached
        </p>
        <p>
          <span className="break-all font-mono">{servers.join(', ')}</span> did
          not answer. The system is checked and updated without it; Hyparvisor
          stays at its version until the server is back.
        </p>
        <Link to="/system#update-server" className="w-fit underline">
          Change the update server
        </Link>
      </div>
    </div>
  );
}
