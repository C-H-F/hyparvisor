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
import { useUpdates } from '@/lib/host-status';
import { cn } from '@/lib/shadcn-utils';
import { client } from '@/trpc-client';
import {
  ExternalLinkIcon,
  Loader2Icon,
  MonitorDownIcon,
  PackageCheckIcon,
  RefreshCwIcon,
} from 'lucide-react';
import { useState } from 'react';
import { isScrolledToBottom, scrollToBottom } from '@/lib/utils';

type State = 'idle' | 'checking' | 'updating';

export default function Update() {
  // The list is shared with the rest of the interface and checked by it.
  const updates = useUpdates();
  const packages = updates.packages ?? [];
  const [updating, setUpdating] = useState(false);
  const state: State = updating
    ? 'updating'
    : updates.checking || !updates.packages
      ? 'checking'
      : 'idle';
  const [updateLog, setUpdateLog] = useState('');

  // An update started elsewhere is still running: follow its log.
  useAsyncEffect(async () => {
    if (await client.system.isUpdating.query()) {
      setUpdating(true);
      await showPendingUpdates();
      setUpdating(false);
      await updates.check();
    }
  }, []);

  return (
    <StandardLayout>
      {(state === 'idle' || state === 'checking') && (
        <div>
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
                                )}/x86_64/${encodeURIComponent(pkg.name)}`} rel="noopener"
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
            </div>
          )}
        </div>
      )}
      {state === 'updating' && (
        <div>
          <div className="flex items-center gap-2">
            <Loader2Icon className="animate-spin opacity-50" />
            <p className="">Updating system...</p>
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
    client.system.update.mutate().catch(console.error);
    setUpdating(true);
    setUpdateLog('');
    await new Promise((cb) => setTimeout(cb, 1000));
    await showPendingUpdates();
    setUpdating(false);
    // Also clears the update notice in the header.
    await updates.check();
  }
  async function showPendingUpdates() {
    let isUpdating = true;
    let currentLogOffset = 0;
    do {
      const newLogs = await client.system.getUpdateStatus.query({
        start: currentLogOffset,
      });
      if (newLogs) {
        currentLogOffset += newLogs.length;
        // Follow the log, unless the user scrolled up to read.
        const atBottom = isScrolledToBottom();
        setUpdateLog((prevLog) => prevLog + newLogs);
        if (atBottom) setTimeout(() => scrollToBottom('bottom'), 0);
      }
      isUpdating = await client.system.isUpdating.query();
      if (isUpdating) await new Promise((cb) => setTimeout(cb, 1000));
    } while (isUpdating);
  }
}
