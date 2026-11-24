import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import {
  DatabaseIcon,
  EraserIcon,
  FolderOpenIcon,
  HardDriveIcon,
  Loader2Icon,
  LockIcon,
  MonitorIcon,
  UsbIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from './shadcn/ui/button';
import { SpaceBar } from './space-bar';
import { FormatDialog } from './format-dialog';
import { useToast } from './shadcn/ui/use-toast';

type Drive = Awaited<ReturnType<typeof client.system.listDrives.query>>[number];
type StorageInfo = Awaited<
  ReturnType<typeof client.system.getStorageInfo.query>
>;
type Volume = Drive['volumes'][number];

// File systems drives.sh can mount.
const mountable = new Set([
  'ext2',
  'ext3',
  'ext4',
  'xfs',
  'btrfs',
  'f2fs',
  'vfat',
  'exfat',
  'ntfs',
]);

const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

// The drives of the host. File systems can be mounted into the storage, to
// store ISOs, disk images and backups on them.
// The storage of Hyparvisor is shown in the drive it is on.
export function DriveList({
  storage,
  onOpen,
}: {
  storage: StorageInfo | null;
  onOpen: (path: string) => void;
}) {
  const [drives, setDrives] = useState<Drive[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [formatting, setFormatting] = useState<Drive | null>(null);
  const { toast } = useToast();

  const load = () =>
    client.system.listDrives
      .query()
      .then(setDrives)
      .catch(() => setDrives([]));
  useEffect(() => {
    load();
  }, []);

  const run = async (uuid: string, action: () => Promise<unknown>) => {
    setBusy(uuid);
    try {
      await action();
    } catch (exc) {
      toast({
        variant: 'destructive',
        title: 'Could not change the drive',
        description: (exc as any)?.message ?? String(exc),
        duration: 10000,
      });
    } finally {
      await load();
      setBusy(null);
    }
  };

  if (!drives) return null;
  // Without a known drive, e.g. when lsblk failed, the storage stands alone.
  const storageAlone = storage && !drives.some((x) => x.holdsStorage);
  if (drives.length === 0 && !storageAlone) return null;
  return (
    <section className="my-4 flex flex-col gap-2">
      <h2 className="font-medium">Drives</h2>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
        {storageAlone && (
          <ul className="rounded-md border p-3 text-sm">
            <StorageRow storage={storage} onOpen={onOpen} />
          </ul>
        )}
        {drives.map((drive) => (
          <DriveCard
            key={drive.path}
            drive={drive}
            storage={drive.holdsStorage ? storage : null}
            busy={busy}
            onMount={(volume) =>
              run(volume.uuid!, async () =>
                onOpen(
                  await client.system.mountDrive.mutate({ uuid: volume.uuid! })
                )
              )
            }
            onUnmount={(volume) =>
              run(volume.uuid!, async () => {
                await client.system.unmountDrive.mutate({ uuid: volume.uuid! });
                // The folder of the drive is gone, back to the storage.
                onOpen(volume.mountedAt!.replace(/\/drives\/[^/]+$/, ''));
              })
            }
            onOpen={onOpen}
            onFormat={() => setFormatting(drive)}
          />
        ))}
      </div>
      {formatting && (
        <FormatDialog
          drive={formatting}
          onClose={() => setFormatting(null)}
          onFormatted={async (path) => {
            setFormatting(null);
            await load();
            onOpen(path);
          }}
        />
      )}
    </section>
  );
}

function DriveCard({
  drive,
  storage,
  busy,
  onMount,
  onUnmount,
  onOpen,
  onFormat,
}: {
  drive: Drive;
  storage: StorageInfo | null;
  busy: string | null;
  onMount: (volume: Volume) => void;
  onUnmount: (volume: Volume) => void;
  onOpen: (path: string) => void;
  onFormat: () => void;
}) {
  // Only drives that are completely free can be erased.
  const formattable =
    !drive.system &&
    drive.usedBy.length === 0 &&
    drive.volumes.every((x) => !x.mountedAt);
  const Icon =
    drive.removable || drive.transport === 'usb' ? UsbIcon : HardDriveIcon;
  return (
    <div className="min-w-0 rounded-md border p-3 text-sm">
      <div className="flex items-center gap-2">
        <Icon className="h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{drive.model ?? drive.path}</p>
          <p className="text-xs text-muted-foreground">
            {drive.path} · {size(drive.size)}
            {drive.transport && ` · ${drive.transport.toUpperCase()}`}
          </p>
        </div>
        {drive.system && (
          <span
            className="flex items-center gap-1 text-xs text-muted-foreground"
            title="Mounted outside of the storage or used as swap, Hyparvisor does not change it."
          >
            <LockIcon className="h-3 w-3" /> System
          </span>
        )}
        {drive.usedBy.length > 0 && (
          <span className="flex items-center gap-1 text-xs text-sky-500">
            <MonitorIcon className="h-3 w-3" /> {drive.usedBy.join(', ')}
          </span>
        )}
        {formattable && (
          <Button
            size="sm"
            variant={drive.volumes.length === 0 ? 'outline' : 'ghost'}
            onClick={onFormat}
          >
            <EraserIcon className="mr-1 h-4 w-4" /> Format
          </Button>
        )}
      </div>
      {storage && (
        <ul className="mt-2 flex flex-col gap-1">
          <StorageRow storage={storage} onOpen={onOpen} />
        </ul>
      )}
      {!drive.system && drive.usedBy.length === 0 && (
        <ul className="mt-2 flex flex-col gap-1">
          {drive.volumes.length === 0 && (
            <li className="text-xs text-muted-foreground">
              No file system. Format it to store files on it, or pass it through
              to a VM as a whole.
            </li>
          )}
          {drive.volumes.map((volume) => (
            <li key={volume.path} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  {volume.label ?? volume.path}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {volume.fileSystem} · {size(volume.size)}
                  </span>
                </p>
                {volume.space && (
                  <SpaceBar space={volume.space} className="mt-1 max-w-64" />
                )}
              </div>
              {busy === volume.uuid ? (
                <Loader2Icon className="h-4 w-4 animate-spin" />
              ) : volume.mountedAt ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onOpen(volume.mountedAt!)}
                  >
                    <FolderOpenIcon className="mr-1 h-4 w-4" /> Open
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onUnmount(volume)}
                  >
                    Unmount
                  </Button>
                </>
              ) : volume.uuid && mountable.has(volume.fileSystem ?? '') ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onMount(volume)}
                >
                  Mount
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Not supported
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// The storage of Hyparvisor, like a volume of its drive: what it is, whether
// boot snapshots include it, and how full it is.
function StorageRow({
  storage,
  onOpen,
}: {
  storage: StorageInfo;
  onOpen: (path: string) => void;
}) {
  const kind = storage.subvolume
    ? `btrfs subvolume ${storage.subvolume}`
    : storage.fileSystem
      ? `Folder on ${storage.fileSystem}`
      : 'Folder';
  const snapshots = storage.subvolume
    ? {
        text: 'Not in boot snapshots',
        title:
          'A subvolume of its own, so restoring a boot snapshot keeps the files in it.',
      }
    : storage.inSnapshots
      ? {
          text: 'In boot snapshots',
          title:
            'A plain folder on the system, so restoring a boot snapshot rolls back the files in it.',
        }
      : null;
  return (
    <li className="flex items-center gap-2">
      <DatabaseIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p
          className="flex flex-wrap items-baseline gap-x-2"
          title="Disk images, ISOs and backups"
        >
          Storage
          <span className="text-xs text-muted-foreground">
            {kind}
            {snapshots && (
              <>
                {' · '}
                <span title={snapshots.title}>{snapshots.text}</span>
              </>
            )}
          </span>
        </p>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {storage.path}
        </p>
        {storage.space && (
          <SpaceBar space={storage.space} className="mt-1 max-w-64" />
        )}
      </div>
      <Button size="sm" variant="ghost" onClick={() => onOpen(storage.path)}>
        <FolderOpenIcon className="mr-1 h-4 w-4" /> Open
      </Button>
    </li>
  );
}
