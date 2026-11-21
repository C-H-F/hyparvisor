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
import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

type Drive = Awaited<ReturnType<typeof client.system.listDrives.query>>[number];
type Format = Awaited<
  ReturnType<typeof client.system.listFormats.query>
>[number];

const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

// Erases a drive and creates one file system on it, which is mounted into
// the storage afterwards. The device name has to be typed to confirm.
export function FormatDialog({
  drive,
  onClose,
  onFormatted,
}: {
  drive: Drive;
  onClose: () => void;
  onFormatted: (path: string) => void;
}) {
  const [formats, setFormats] = useState<Format[] | null>(null);
  const [chosen, setChosen] = useState<Format['id']>('ext4');
  const [label, setLabel] = useState('Data');
  const [typed, setTyped] = useState('');
  const [phase, setPhase] = useState<'confirm' | 'formatting' | 'error'>(
    'confirm'
  );
  const [error, setError] = useState('');
  const deviceName = drive.path.replace(/^\/dev\//, '');
  const format = formats?.find((x) => x.id === chosen);

  useEffect(() => {
    client.system.listFormats
      .query()
      .then(setFormats)
      .catch(() => setFormats([]));
  }, []);

  const labelValid =
    /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(label) &&
    label.length <= (format?.maxLabel ?? 0);
  const canFormat =
    phase === 'confirm' &&
    !!format?.available &&
    labelValid &&
    typed.trim() === deviceName;

  const run = async () => {
    if (!canFormat) return;
    setPhase('formatting');
    try {
      onFormatted(
        await client.system.formatDrive.mutate({
          path: drive.path,
          format: chosen,
          label,
        })
      );
    } catch (exc) {
      setError((exc as any)?.message ?? String(exc));
      setPhase('error');
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && phase !== 'formatting' && onClose()}
    >
      {/* Header and buttons stay, the middle scrolls on small screens. */}
      <DialogContent className="flex max-w-xl flex-col overflow-y-hidden">
        <DialogHeader>
          <DialogTitle>
            Format {drive.model ?? drive.path} ({size(drive.size)})
          </DialogTitle>
          <DialogDescription>
            The drive gets one partition with the new file system and is mounted
            into the storage afterwards.
          </DialogDescription>
        </DialogHeader>

        {phase === 'error' ? (
          <p className="text-sm text-red-500">{error}</p>
        ) : (
          <form
            className="-mx-6 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6"
            onSubmit={(event) => {
              event.preventDefault();
              run();
            }}
          >
            <fieldset
              className="flex flex-col gap-1"
              disabled={phase === 'formatting'}
            >
              <legend className="mb-1 text-sm font-medium">File system</legend>
              {!formats && <Loader2 className="h-4 w-4 animate-spin" />}
              <div className="grid gap-1 sm:grid-cols-2">
                {formats
                  ?.filter((x) => x.available)
                  .map((x) => (
                    <label
                      key={x.id}
                      className={
                        'flex cursor-pointer gap-3 rounded-md border p-2 text-sm hover:bg-accent' +
                        (chosen === x.id ? ' border-primary' : '')
                      }
                    >
                      <input
                        type="radio"
                        name="format"
                        className="mt-1"
                        checked={chosen === x.id}
                        onChange={() => setChosen(x.id)}
                      />
                      <span>
                        <span className="font-medium">{x.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {x.description}
                        </span>
                      </span>
                    </label>
                  ))}
              </div>
              {/* One line instead of a card each, they cannot be chosen. */}
              {formats?.some((x) => !x.available) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  More with features:{' '}
                  {formats
                    .filter((x) => !x.available)
                    .map((x, i) => (
                      <span key={x.id}>
                        {i > 0 && ', '}
                        <Link
                          to={`/system/features#${x.feature ?? 'filesystems'}`}
                          className="underline"
                          title={x.description}
                        >
                          {x.name}
                        </Link>
                      </span>
                    ))}
                </p>
              )}
            </fieldset>

            <div className="flex flex-col gap-1">
              <Label htmlFor="format-label">Name</Label>
              <Input
                id="format-label"
                value={label}
                maxLength={format?.maxLabel}
                disabled={phase === 'formatting'}
                onChange={(event) => setLabel(event.target.value)}
              />
              <p
                className={
                  'text-xs ' +
                  (labelValid ? 'text-muted-foreground' : 'text-red-500')
                }
              >
                Letters, digits, - and _, at most {format?.maxLabel ?? '…'}{' '}
                characters. Also the name of the folder in the storage.
              </p>
            </div>

            <div className="flex gap-3 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
              <div>
                <p>
                  Everything on <b>{drive.path}</b> is erased
                  {drive.volumes.length > 0 && ', including:'}
                </p>
                {drive.volumes.length > 0 && (
                  <ul className="mt-1 list-disc pl-5">
                    {drive.volumes.map((x) => (
                      <li key={x.path}>
                        {x.label ?? x.path} ({x.fileSystem}, {size(x.size)})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="format-confirm">
                Type <b className="font-mono">{deviceName}</b> to confirm
              </Label>
              <Input
                id="format-confirm"
                autoComplete="off"
                spellCheck={false}
                value={typed}
                disabled={phase === 'formatting'}
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
            {/* Lets Enter submit the form. */}
            <button type="submit" hidden />
          </form>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={onClose}
            disabled={phase === 'formatting'}
          >
            {phase === 'error' ? 'Close' : 'Cancel'}
          </Button>
          {phase !== 'error' && (
            <Button variant="destructive" onClick={run} disabled={!canFormat}>
              {phase === 'formatting' && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Format
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
