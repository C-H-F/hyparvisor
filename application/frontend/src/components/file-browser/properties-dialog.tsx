import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/shadcn/ui/dialog';
import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import { File, Folder, Link2, Loader2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

export type FileProperties = Awaited<
  ReturnType<typeof client.file.properties.query>
>;
export type PropertiesFunc = (path: string) => Promise<FileProperties>;

const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });
const exact = new Intl.NumberFormat('en');
const dateFormat = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

const typeNames: Record<FileProperties['type'], string> = {
  dir: 'Folder',
  file: 'File',
  symlink: 'Symbolic link',
  other: 'Special file',
};

// Details of a file or folder. A folder is measured on opening, which may
// take a moment for large ones.
export function PropertiesDialog({
  path,
  properties,
  onClose,
}: {
  path: string | null;
  properties: PropertiesFunc;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<FileProperties | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setInfo(null);
    setError(null);
    if (path === null) return;
    let active = true;
    properties(path).then(
      (x) => active && setInfo(x),
      (exc) => active && setError(exc?.message ?? String(exc))
    );
    return () => {
      active = false;
    };
  }, [path]);

  const name = path?.substring(path.lastIndexOf('/') + 1) || path;
  const Icon =
    info?.type === 'dir' ? Folder : info?.type === 'symlink' ? Link2 : File;

  return (
    <Dialog open={path !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <Icon className="h-5 w-5 shrink-0 text-muted-foreground" />
            <span className="truncate">{name}</span>
          </DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">
            {path}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : !info ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Reading the properties…
          </p>
        ) : (
          <div className="flex flex-col gap-4 text-sm">
            <Group>
              <Entry label="Type">{typeNames[info.type]}</Entry>
              {info.target && (
                <Entry label="Points to">
                  <span className="break-all font-mono text-xs">
                    {info.target}
                  </span>
                </Entry>
              )}
              <Entry label="Size">
                <span title={`${exact.format(info.size)} bytes`}>
                  {info.contains?.incomplete && 'at least '}
                  {size(info.size)}
                </span>
                {info.allocated < info.size * 0.9 && (
                  <span className="text-muted-foreground">
                    {' '}
                    · {size(info.allocated)} on disk
                  </span>
                )}
              </Entry>
              {info.contains && (
                <Entry label="Contains">
                  {exact.format(info.contains.files)}{' '}
                  {info.contains.files === 1 ? 'file' : 'files'},{' '}
                  {exact.format(info.contains.folders)}{' '}
                  {info.contains.folders === 1 ? 'folder' : 'folders'}
                  {info.contains.incomplete && (
                    <p className="text-xs text-muted-foreground">
                      Some folders inside cannot be read by Hyparvisor, so there
                      may be more.
                    </p>
                  )}
                </Entry>
              )}
            </Group>

            {info.image && (
              <Group title="Disk image">
                <Entry label="Format">{info.image.format}</Entry>
                <Entry label="Size for the VM">
                  {size(info.image.virtualSize)}
                </Entry>
                {info.image.backingFile && (
                  <Entry label="Based on">
                    <span className="break-all font-mono text-xs">
                      {info.image.backingFile}
                    </span>
                  </Entry>
                )}
              </Group>
            )}

            <Group>
              <Entry label="Owner">
                {info.owner}
                <span className="text-muted-foreground"> · {info.group}</span>
              </Entry>
              <Entry label="Permissions">
                <span className="font-mono">{info.mode}</span>
              </Entry>
            </Group>

            <Group>
              <Entry label="Modified">{dateFormat.format(info.modified)}</Entry>
              {info.created && (
                <Entry label="Created">{dateFormat.format(info.created)}</Entry>
              )}
              <Entry label="Accessed">{dateFormat.format(info.accessed)}</Entry>
            </Group>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 border-t pt-3">
      {title && (
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
      )}
      <dl className="flex flex-col gap-1.5">{children}</dl>
    </section>
  );
}

function Entry({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
