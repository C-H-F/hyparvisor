import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/shadcn/ui/dialog';
import { Button } from '@/components/shadcn/ui/button';
import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import { Download, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';

type BackupInfo = Awaited<ReturnType<typeof client.vm.getBackupInfo.query>>;
type BackupFile = BackupInfo['files'][number];

const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

const kinds: Record<BackupFile['kind'], string> = {
  disk: 'Disk',
  backing: 'Base image',
  iso: 'ISO',
  nvram: 'UEFI variables',
  tpm: 'TPM state',
};

const reasons: Record<BackupInfo['skipped'][number]['reason'], string> = {
  physical: 'physical drive, not copied',
  unsupported: 'not a local file',
  missing: 'file is missing',
  unreadable: 'file is not readable',
};

const fileName = (path: string) => path.substring(path.lastIndexOf('/') + 1);

// Downloads a shut off VM as one ZIP file with its configuration and every
// file it needs. The browser saves the file itself, so its size does not
// matter.
export function BackupDialog({
  name,
  onClose,
}: {
  name: string;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [error, setError] = useState('');
  const [includeIsos, setIncludeIsos] = useState(true);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    client.vm.getBackupInfo
      .query({ name })
      .then(setInfo)
      .catch((exc) => setError((exc as any)?.message ?? String(exc)));
  }, [name]);

  const files = info?.files.filter((x) => includeIsos || x.kind !== 'iso');
  const isoSize =
    info?.files
      .filter((x) => x.kind === 'iso')
      .reduce((sum, x) => sum + x.size, 0) ?? 0;
  const total = files?.reduce((sum, x) => sum + x.size, 0) ?? 0;
  const shutOff = info?.state === 'shut off';

  const download = async () => {
    try {
      const url = await client.vm.getBackupUrl.query({ name, includeIsos });
      // A plain link, the browser streams it to disk.
      const link = document.createElement('a');
      link.href = url;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setStarted(true);
    } catch (exc) {
      setError((exc as any)?.message ?? String(exc));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-w-xl flex-col overflow-y-hidden">
        <DialogHeader>
          <DialogTitle>Back up {name}</DialogTitle>
          <DialogDescription>
            Downloads the configuration and every file the VM needs as one ZIP
            file.
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-6 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 text-sm">
          {error && <p className="text-red-500">{error}</p>}
          {!info && !error && <Loader2 className="h-4 w-4 animate-spin" />}
          {info && !shutOff && (
            <p className="rounded-md border border-yellow-500/40 bg-yellow-500/10 p-3">
              Shut down the VM first. Its disks change while it runs, a copy
              would not be usable.
            </p>
          )}
          {info && files && (
            <>
              <ul className="flex flex-col gap-1">
                {files.map((x) => (
                  <li key={x.path} className="flex gap-3" title={x.path}>
                    <span className="w-28 shrink-0 text-muted-foreground">
                      {kinds[x.kind]}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {x.kind === 'nvram' || x.kind === 'tpm'
                        ? fileName(x.path)
                        : x.path}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {size(x.size)}
                    </span>
                  </li>
                ))}
              </ul>
              {info.skipped.length > 0 && (
                <div>
                  <p className="font-medium">Not included</p>
                  <ul className="mt-1 flex flex-col gap-1 text-muted-foreground">
                    {info.skipped.map((x, i) => (
                      <li key={i} className="truncate" title={x.source}>
                        {x.target && <span className="mr-2">{x.target}</span>}
                        {x.source ?? ''} ({reasons[x.reason]})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {isoSize > 0 && (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    id="backup-include-isos"
                    type="checkbox"
                    checked={includeIsos}
                    onChange={(event) => setIncludeIsos(event.target.checked)}
                  />
                  Include ISOs ({size(isoSize)})
                </label>
              )}
              <p>
                Size of the backup:{' '}
                <b className="tabular-nums">{size(total)}</b>
              </p>
              {started && (
                <p className="rounded-md border border-sky-500/40 bg-sky-500/10 p-3">
                  The download has started. Do not start the VM until it has
                  finished, otherwise the download is cancelled.
                </p>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={download} disabled={!shutOff || !files}>
            <Download className="mr-2 h-4 w-4" />
            Download
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
