import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/shadcn/ui/dialog';
import { Button } from '@/components/shadcn/ui/button';
import { Input } from '@/components/shadcn/ui/input';
import { Label } from '@/components/shadcn/ui/label';
import { readBackupHead } from '@/lib/backup-zip';
import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import { AlertTriangle, Loader2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

type RestorePlan = Awaited<ReturnType<typeof client.vm.checkRestore.mutate>>;
type RestoreFile = RestorePlan['files'][number];

const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

const kinds: Record<RestoreFile['kind'], string> = {
  disk: 'Disk',
  backing: 'Base image',
  iso: 'ISO',
  nvram: 'UEFI variables',
  tpm: 'TPM state',
};

function fileState(file: RestoreFile) {
  if (file.action === 'keep') return 'already here, kept';
  if (file.kind === 'nvram' || file.kind === 'tpm') return 'replaced';
  return file.exists ? 'overwritten' : 'new';
}

const errorText = (exc: unknown) => (exc as any)?.message ?? String(exc);

type Phase =
  | { name: 'choose' }
  | { name: 'checking' }
  | { name: 'plan' }
  | { name: 'uploading'; sent: number; total: number }
  | { name: 'restoring' }
  | { name: 'done'; vm: string }
  | { name: 'error'; message: string };

// Restores a backup of the backup dialog. The browser reads the manifest
// from the start of the file, the host says what would happen, and after
// confirming, the file is uploaded and unpacked while it is received.
export function RestoreDialog({
  onClose,
  onRestored,
}: {
  onClose: () => void;
  onRestored: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [head, setHead] = useState<{ manifest: string; xml: string } | null>(
    null
  );
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: 'choose' });
  const [typed, setTyped] = useState('');
  const request = useRef<XMLHttpRequest | null>(null);
  const busy = phase.name === 'uploading' || phase.name === 'restoring';

  // Leaving the page would cancel the upload.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const choose = async (chosen: File | undefined) => {
    setFile(chosen ?? null);
    setPlan(null);
    setTyped('');
    if (!chosen) return setPhase({ name: 'choose' });
    setPhase({ name: 'checking' });
    try {
      const read = await readBackupHead(chosen);
      setHead(read);
      setPlan(await client.vm.checkRestore.mutate(read));
      setPhase({ name: 'plan' });
    } catch (exc) {
      setPhase({ name: 'error', message: errorText(exc) });
    }
  };

  const restore = async () => {
    if (!file || !head) return;
    let upload: { id: string; url: string };
    try {
      upload = await client.vm.prepareRestore.mutate(head);
    } catch (exc) {
      return setPhase({ name: 'error', message: errorText(exc) });
    }
    setPhase({ name: 'uploading', sent: 0, total: file.size });
    const xhr = new XMLHttpRequest();
    request.current = xhr;
    xhr.open('POST', upload.url);
    xhr.setRequestHeader('Content-Type', 'application/zip');
    xhr.upload.onprogress = (event) =>
      setPhase(
        event.loaded >= file.size
          ? { name: 'restoring' }
          : { name: 'uploading', sent: event.loaded, total: file.size }
      );
    xhr.onload = () => {
      request.current = null;
      if (xhr.status === 200) {
        setPhase({ name: 'done', vm: plan?.name ?? '' });
        onRestored();
      } else
        setPhase({
          name: 'error',
          message: xhr.responseText || `Upload failed (${xhr.status}).`,
        });
    };
    // The host closes the connection when it refuses the rest of an upload,
    // the reason is in its status.
    xhr.onerror = async () => {
      request.current = null;
      const status = await client.vm.getRestoreStatus
        .query({ id: upload.id })
        .catch(() => null);
      setPhase({
        name: 'error',
        message:
          status?.error ?? 'The upload was interrupted, nothing was changed.',
      });
    };
    xhr.onabort = () => {
      request.current = null;
      setPhase({ name: 'error', message: 'Cancelled, nothing was changed.' });
    };
    xhr.send(file);
  };

  const replaces = plan?.replaces;
  const confirmed = !replaces || typed.trim() === plan?.name;
  const canRestore =
    phase.name === 'plan' && !!plan && plan.problems.length === 0 && confirmed;
  const missingDrives = plan?.skipped.filter((x) => !x.present) ?? [];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-w-xl flex-col overflow-y-hidden">
        <DialogHeader>
          <DialogTitle>Restore a VM</DialogTitle>
          <DialogDescription>
            From a ZIP file of a backup. Its files go back to where they were.
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-6 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 text-sm">
          {!busy && phase.name !== 'done' && (
            <Input
              id="restore-file"
              type="file"
              accept=".zip,application/zip"
              onChange={(event) => choose(event.target.files?.[0])}
            />
          )}
          {phase.name === 'checking' && (
            <Loader2 className="h-4 w-4 animate-spin" />
          )}
          {phase.name === 'error' && (
            <p className="text-red-500">{phase.message}</p>
          )}

          {plan && phase.name !== 'done' && phase.name !== 'error' && (
            <>
              <p>
                <b>{plan.name}</b>, backed up{' '}
                {new Date(plan.created).toLocaleString()}.{' '}
                {replaces
                  ? `Replaces the VM "${replaces.name}" with its disks.`
                  : 'Creates the VM.'}
              </p>

              <ul className="flex flex-col gap-1">
                {plan.files.map((x) => (
                  <li key={x.path} className="flex gap-3" title={x.path}>
                    <span className="w-28 shrink-0 text-muted-foreground">
                      {kinds[x.kind]}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {x.path.substring(x.path.lastIndexOf('/') + 1)}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {fileState(x)}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {size(x.size)}
                    </span>
                  </li>
                ))}
              </ul>

              {missingDrives.length > 0 && (
                <div>
                  <p className="font-medium">Not in the backup, missing here</p>
                  <ul className="mt-1 flex flex-col gap-1 text-muted-foreground">
                    {missingDrives.map((x, i) => (
                      <li key={i} className="truncate" title={x.source}>
                        {x.target && <span className="mr-2">{x.target}</span>}
                        {x.source}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The VM only starts once they are connected, or removed from
                    the VM.
                  </p>
                </div>
              )}

              {plan.space.map((x) => (
                <p key={x.path} className="text-muted-foreground">
                  {x.path}: needs {size(x.needed)}, {size(x.free)} free
                </p>
              ))}

              {plan.problems.length > 0 && (
                <ul className="flex flex-col gap-1 rounded-md border border-red-500/40 bg-red-500/10 p-3">
                  {plan.problems.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              )}

              {replaces && plan.problems.length === 0 && (
                <>
                  <div className="flex gap-3 rounded-md border border-red-500/40 bg-red-500/10 p-3">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                    <p>
                      The current disks of <b>{replaces.name}</b> are
                      overwritten with the ones of the backup.
                    </p>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="restore-confirm">
                      Type <b className="font-mono">{plan.name}</b> to confirm
                    </Label>
                    <Input
                      id="restore-confirm"
                      autoComplete="off"
                      spellCheck={false}
                      value={typed}
                      onChange={(event) => setTyped(event.target.value)}
                    />
                  </div>
                </>
              )}
            </>
          )}

          {phase.name === 'uploading' && (
            <div className="flex flex-col gap-1">
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-secondary"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={phase.total}
                aria-valuenow={phase.sent}
              >
                <div
                  className="h-full bg-primary"
                  style={{ width: `${(phase.sent / phase.total) * 100}%` }}
                />
              </div>
              <p className="tabular-nums text-muted-foreground">
                {size(phase.sent)} of {size(phase.total)} uploaded. Keep this
                page open.
              </p>
            </div>
          )}
          {phase.name === 'restoring' && (
            <p className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Moving the files into
              place …
            </p>
          )}
          {phase.name === 'done' && (
            <p>
              <Link
                to={'/vm/show/' + encodeURIComponent(phase.vm)}
                className="font-medium underline"
              >
                {phase.vm}
              </Link>{' '}
              has been restored.
            </p>
          )}
        </div>

        <DialogFooter>
          {phase.name === 'uploading' ? (
            <Button variant="outline" onClick={() => request.current?.abort()}>
              Cancel upload
            </Button>
          ) : (
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Close
            </Button>
          )}
          {phase.name !== 'done' && (
            <Button onClick={restore} disabled={!canRestore}>
              {busy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              Restore
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
