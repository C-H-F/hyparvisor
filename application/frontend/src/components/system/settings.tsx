import ComboBox from '@/components/combobox';
import { Button } from '@/components/shadcn/ui/button';
import { Input } from '@/components/shadcn/ui/input';
import { Label } from '@/components/shadcn/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/shadcn/ui/select';
import { Switch } from '@/components/shadcn/ui/switch';
import { useHostStore, useHostname } from '@/lib/host-status';
import { cn } from '@/lib/shadcn-utils';
import { client } from '@/trpc-client';
import { Loader2, Star, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Pill } from './parts';

type TimeSettings = Awaited<
  ReturnType<typeof client.host.getTimeSettings.query>
>;
type VncSettings = Awaited<ReturnType<typeof client.host.getVncSettings.query>>;
type UpdateServer = Awaited<
  ReturnType<typeof client.host.getUpdateServer.query>
>;
type SessionLength = Awaited<
  ReturnType<typeof client.host.getSessionLength.query>
>;

const HOUR = 60 * 60 * 1000;
const HOSTNAME = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

const errorText = (exc: unknown) =>
  (exc as { message?: string })?.message ?? String(exc);

// Settings of the host that have no page of their own. Only administrators
// may change them.
export function Settings() {
  const [administrator, setAdministrator] = useState(false);
  useEffect(() => {
    client.user.getSessionInfo
      .query()
      .then((x) => setAdministrator(x.role === 'Administrator'))
      .catch(() => {});
  }, []);
  return (
    <section aria-labelledby="settings" className="flex flex-col gap-3">
      <h2 id="settings" className="text-base font-semibold">
        Settings
      </h2>
      <div className="divide-y rounded-lg border bg-card">
        <HostnameRow canEdit={administrator} />
        <TimeRow canEdit={administrator} />
        <SessionRow canEdit={administrator} />
        <VncRow canEdit={administrator} />
        <UpdateServerRow canEdit={administrator} />
      </div>
      {!administrator && (
        <p className="text-xs text-muted-foreground">
          Only administrators can change these settings.
        </p>
      )}
    </section>
  );
}

// One setting: what it is, its value, and a button that opens its editor in
// place.
function Row({
  id,
  highlight = false,
  label,
  hint,
  canEdit,
  editing,
  onEdit,
  editLabel = 'Change',
  value,
  editor,
  saving,
  error,
  onCancel,
  onSave,
  saveDisabled,
}: {
  // For links like /system#update-server.
  id?: string;
  // A glow that shows where to look, after such a link.
  highlight?: boolean;
  label: string;
  hint: string;
  canEdit: boolean;
  editing: boolean;
  onEdit: () => void;
  editLabel?: string;
  value: ReactNode;
  editor: ReactNode;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: () => void;
  saveDisabled?: boolean;
}) {
  return (
    <div
      id={id}
      className={cn(
        'grid scroll-mt-24 items-center gap-x-4 gap-y-3 px-5 py-4 text-sm transition-shadow duration-500 md:grid-cols-[12rem_minmax(0,1fr)_auto]',
        editing && 'items-start bg-muted/40',
        highlight &&
          'relative z-10 rounded-lg shadow-[0_0_0_2px_rgb(14_165_233),0_0_28px_4px_rgb(14_165_233/0.45)]'
      )}
    >
      <div>
        <p className="font-medium">{label}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        {editing ? editor : value}
        {editing && error && (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="flex gap-2 md:justify-end">
        {editing ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={onCancel}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={saving || saveDisabled}
              onClick={onSave}
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            disabled={!canEdit}
            title={canEdit ? undefined : 'Only administrators can change this.'}
            onClick={onEdit}
          >
            {editLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

// Editing state shared by the rows: open, saving and the last error.
function useEditor() {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (action: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await action();
      setEditing(false);
    } catch (exc) {
      setError(errorText(exc));
    } finally {
      setSaving(false);
    }
  };
  return {
    editing,
    saving,
    error,
    save,
    open: () => {
      setError(null);
      setEditing(true);
    },
    close: () => setEditing(false),
  };
}

function HostnameRow({ canEdit }: { canEdit: boolean }) {
  const hostname = useHostname();
  const setStoreHostname = useHostStore((x) => x.setHostname);
  const editor = useEditor();
  const [name, setName] = useState('');
  const valid = HOSTNAME.test(name);
  const save = () =>
    editor.save(async () => {
      await client.host.setHostname.mutate({ hostname: name });
      setStoreHostname(name);
    });
  return (
    <Row
      label="Host name"
      hint="Shown in the panel and on the network"
      canEdit={canEdit && hostname !== null}
      editing={editor.editing}
      onEdit={() => {
        setName(hostname ?? '');
        editor.open();
      }}
      editLabel="Rename"
      value={<span className="font-mono">{hostname ?? '…'}</span>}
      editor={
        <>
          <Label htmlFor="system-hostname" className="sr-only">
            Host name
          </Label>
          <Input
            id="system-hostname"
            className="max-w-xs font-mono"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && valid) save();
              if (e.key === 'Escape') editor.close();
            }}
          />
          <p className="text-xs text-muted-foreground">
            {valid || name === ''
              ? 'Up to 63 letters, digits and dashes. Other computers may know the host by its old name until their DNS cache expires.'
              : 'Use only letters, digits and dashes, and no dash at the start or end.'}
          </p>
        </>
      }
      saving={editor.saving}
      error={editor.error}
      onCancel={editor.close}
      onSave={save}
      saveDisabled={!valid || name === hostname}
    />
  );
}

function TimeRow({ canEdit }: { canEdit: boolean }) {
  const [settings, setSettings] = useState<TimeSettings | null>(null);
  // Difference between the clock of the host and that of the browser.
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [zones, setZones] = useState<string[] | null>(null);
  const [zone, setZone] = useState('');
  const [ntp, setNtp] = useState(false);
  const editor = useEditor();

  const show = (x: TimeSettings) => {
    setSettings(x);
    setOffset(x.now - Date.now());
  };
  useEffect(() => {
    client.host.getTimeSettings.query().then(show, () => {});
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const clock = useMemo(
    () =>
      settings
        ? new Intl.DateTimeFormat('en', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: settings.timezone,
          })
        : null,
    [settings?.timezone]
  );
  const zoneValues = useMemo(
    () => Object.fromEntries((zones ?? []).map((x) => [x, x])),
    [zones]
  );

  return (
    <Row
      label="Time"
      hint="Logins, updates and backups use it"
      canEdit={canEdit && settings !== null}
      editing={editor.editing}
      onEdit={() => {
        setZone(settings!.timezone);
        setNtp(settings!.ntp);
        if (!zones)
          client.host.listTimezones.query().then(setZones, () => setZones([]));
        editor.open();
      }}
      value={
        settings ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono tabular-nums">
              {clock?.format(now + offset)}
            </span>
            <span className="text-muted-foreground">{settings.timezone}</span>
            {settings.synchronized ? (
              <Pill tone="ok" dot>
                Synchronized
              </Pill>
            ) : settings.ntp ? (
              <Pill tone="attention" dot>
                Not synchronized yet
              </Pill>
            ) : (
              <Pill tone="neutral">Set by hand</Pill>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground">…</span>
        )
      }
      editor={
        <>
          <div className="max-w-xs">
            {zones ? (
              <ComboBox
                kindName="time zone"
                values={zoneValues}
                selected={zone}
                onSelect={setZone}
              />
            ) : (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading the time
                zones…
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id="system-ntp"
              checked={ntp}
              disabled={!settings?.canNtp}
              onCheckedChange={setNtp}
            />
            <Label htmlFor="system-ntp">Synchronize over the network</Label>
          </div>
          {!settings?.canNtp && (
            <p className="text-xs text-muted-foreground">
              No time synchronization service is installed on the host.
            </p>
          )}
        </>
      }
      saving={editor.saving}
      error={editor.error}
      onCancel={editor.close}
      onSave={() =>
        editor.save(async () =>
          show(
            await client.host.setTimeSettings.mutate({
              timezone: zone !== settings?.timezone ? zone : undefined,
              ntp: ntp !== settings?.ntp ? ntp : undefined,
            })
          )
        )
      }
      saveDisabled={
        !zone || (zone === settings?.timezone && ntp === settings?.ntp)
      }
    />
  );
}

const PRESETS = [1, 8, 24, 7 * 24];
const presetLabel = (hours: number) =>
  hours % 24 === 0 && hours >= 48
    ? `${hours / 24} days`
    : hours === 1
      ? '1 hour'
      : `${hours} hours`;
const lengthLabel = (ms: number) => {
  const hours = ms / HOUR;
  if (Number.isInteger(hours)) return presetLabel(hours);
  return `${Math.round(ms / 60000)} minutes`;
};

function SessionRow({ canEdit }: { canEdit: boolean }) {
  const [length, setLength] = useState<SessionLength | null>(null);
  // Hours, as typed.
  const [hours, setHours] = useState('');
  const [custom, setCustom] = useState(false);
  const editor = useEditor();
  useEffect(() => {
    client.host.getSessionLength.query().then(setLength, () => {});
  }, []);

  const ms = Math.round(Number(hours) * HOUR);
  const valid =
    !!length && Number.isFinite(ms) && ms >= length.min && ms <= length.max;

  return (
    <Row
      label="Session length"
      hint="For every user of this host"
      canEdit={canEdit && length !== null}
      editing={editor.editing}
      onEdit={() => {
        const current = length!.length / HOUR;
        setHours(String(+current.toFixed(2)));
        setCustom(!PRESETS.includes(current));
        editor.open();
      }}
      value={<span>{length ? lengthLabel(length.length) : '…'}</span>}
      editor={
        <>
          <div
            className="flex flex-wrap gap-1.5"
            role="radiogroup"
            aria-label="Session length"
          >
            {PRESETS.map((x) => {
              const checked = !custom && Number(hours) === x;
              return (
                <Button
                  key={x}
                  type="button"
                  size="sm"
                  variant="outline"
                  role="radio"
                  aria-checked={checked}
                  className={cn(
                    checked && 'border-foreground ring-1 ring-foreground'
                  )}
                  onClick={() => {
                    setCustom(false);
                    setHours(String(x));
                  }}
                >
                  {presetLabel(x)}
                </Button>
              );
            })}
            <Button
              type="button"
              size="sm"
              variant="outline"
              role="radio"
              aria-checked={custom}
              className={cn(
                custom && 'border-foreground ring-1 ring-foreground'
              )}
              onClick={() => setCustom(true)}
            >
              Custom…
            </Button>
          </div>
          {custom && (
            <div className="flex items-center gap-2">
              <Input
                id="system-session-hours"
                type="number"
                min={0.25}
                max={720}
                step={0.25}
                className="w-28"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
              <Label htmlFor="system-session-hours">hours</Label>
            </div>
          )}
          <p className="max-w-prose text-xs text-muted-foreground">
            {valid || !length
              ? 'Opening a page extends the session. Two hours before it ends, a badge at the account points to “Extend session”. Applies from the next login or extension.'
              : `Choose between ${lengthLabel(length.min)} and ${lengthLabel(length.max)}.`}
          </p>
        </>
      }
      saving={editor.saving}
      error={editor.error}
      onCancel={editor.close}
      onSave={() =>
        editor.save(async () => {
          await client.host.setSessionLength.mutate({ length: ms });
          setLength((x) => (x ? { ...x, length: ms } : x));
        })
      }
      saveDisabled={!valid || ms === length?.length}
    />
  );
}

const vncLabel = (settings: VncSettings, address: string) => {
  const choice = settings.choices.find((x) => x.address === address);
  if (!choice) return address;
  return address === '127.0.0.1' || address === '0.0.0.0'
    ? choice.label
    : `${address} (${choice.label})`;
};

// Where the VNC displays of the VMs listen. Only through Hyparvisor by
// default; in a trusted network also on every or one adapter, for a VNC
// client of its own.
function VncRow({ canEdit }: { canEdit: boolean }) {
  const [settings, setSettings] = useState<VncSettings | null>(null);
  const [address, setAddress] = useState('');
  const [restart, setRestart] = useState<string[]>([]);
  const editor = useEditor();
  const load = () =>
    client.host.getVncSettings.query().then(setSettings, () => {});
  useEffect(() => {
    load();
  }, []);
  const differing = settings?.differing ?? [];

  return (
    <Row
      label="VNC displays"
      hint="Where VNC clients reach the consoles of the VMs"
      canEdit={canEdit && settings !== null}
      editing={editor.editing}
      onEdit={() => {
        setAddress(settings!.address);
        editor.open();
      }}
      value={
        settings ? (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{vncLabel(settings, settings.address)}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {settings.address}
              </span>
              {settings.address === '127.0.0.1' ? (
                <Pill tone="ok" dot>
                  Login required
                </Pill>
              ) : (
                <Pill
                  tone="attention"
                  title="VNC has no password here: whoever reaches the address sees and controls the VM."
                >
                  No login
                </Pill>
              )}
            </div>
            {differing.length > 0 && (
              <p className="text-xs text-yellow-800 dark:text-yellow-300">
                {differing.length === 1
                  ? `${differing[0].vm} listens on ${differing[0].address}.`
                  : `${differing.length} VMs listen elsewhere: ${differing
                      .map((x) => `${x.vm} (${x.address})`)
                      .join(', ')}.`}{' '}
                Saving the setting moves them.
              </p>
            )}
            {restart.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Takes effect for {restart.join(', ')} at the next start.
              </p>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground">…</span>
        )
      }
      editor={
        settings && (
          <>
            <Select value={address} onValueChange={setAddress}>
              <SelectTrigger id="system-vnc" className="max-w-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {settings.choices.map((x) => (
                  <SelectItem key={x.address} value={x.address}>
                    {vncLabel(settings, x.address)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="max-w-prose text-xs text-muted-foreground">
              {address === '127.0.0.1'
                ? 'The consoles open only in Hyparvisor, after logging in.'
                : 'VNC clients can connect without a password. Use this only in a network you trust.'}{' '}
              Saving writes the address into every VM; running VMs take it at
              their next start.
            </p>
          </>
        )
      }
      saving={editor.saving}
      error={editor.error}
      onCancel={editor.close}
      onSave={() =>
        editor.save(async () => {
          const result = await client.host.setVncListen.mutate({ address });
          setRestart(result.restart);
          await load();
          if (result.failed.length)
            throw new Error(
              result.failed.map((x) => `${x.vm}: ${x.reason}`).join('\n')
            );
        })
      }
      saveDisabled={address === settings?.address && differing.length === 0}
    />
  );
}

const SERVER =
  /^https?:\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?(\/[A-Za-z0-9._~%/-]*)?$/;
type ServerChoice = 'off' | 'github' | 'custom';
const SERVER_CHOICES: { value: ServerChoice; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'github', label: 'GitHub releases' },
  { value: 'custom', label: 'Other server…' },
];

// Where the system update gets new versions of Hyparvisor: the latest
// GitHub release, or a build machine running "bun run serve".
function UpdateServerRow({ canEdit }: { canEdit: boolean }) {
  const [settings, setSettings] = useState<UpdateServer | null>(null);
  const [choice, setChoice] = useState<ServerChoice>('off');
  const [url, setUrl] = useState('');
  const [signed, setSigned] = useState(true);
  const checkUpdates = useHostStore((x) => x.checkUpdates);
  const editor = useEditor();
  useEffect(() => {
    client.host.getUpdateServer.query().then(setSettings, () => {});
  }, []);

  // Servers saved under a name, to switch between them without typing.
  const [saveName, setSaveName] = useState('');
  const [savedBusy, setSavedBusy] = useState(false);
  const [savedError, setSavedError] = useState<string | null>(null);
  const changeSaved = async (action: () => Promise<UpdateServer>) => {
    setSavedBusy(true);
    setSavedError(null);
    try {
      setSettings(await action());
      return true;
    } catch (exc) {
      setSavedError(errorText(exc));
      return false;
    } finally {
      setSavedBusy(false);
    }
  };
  const saveCurrent = async () => {
    const name = saveName.trim();
    if (!name || savedBusy) return;
    if (
      await changeSaved(() =>
        client.host.saveUpdateServer.mutate({ name, url, signed })
      )
    )
      setSaveName('');
  };
  const deleteSaved = (name: string) =>
    changeSaved(() => client.host.deleteSavedUpdateServer.mutate({ name }));
  const savedAs = (server: string | null | undefined, isSigned: boolean) =>
    settings?.saved.find((x) => x.url === server && x.signed === isSigned);

  // "Choose a server…" on the dashboard links here: the editor opens with
  // another server chosen, and a glow shows where to look.
  const { hash } = useLocation();
  const [highlight, setHighlight] = useState(false);
  // The role of the user may arrive after the settings: the glow comes
  // first, the editor opens once it is known that the user may edit.
  const shown = useRef(false);
  const opened = useRef(false);
  useEffect(() => {
    if (hash !== '#update-server' || !settings) return;
    if (!shown.current) {
      shown.current = true;
      setHighlight(true);
    }
    if (canEdit && !opened.current) {
      opened.current = true;
      setChoice('custom');
      setUrl(
        settings.server && settings.server !== settings.github
          ? settings.server
          : ''
      );
      setSigned(settings.signed);
      editor.open();
    }
    document
      .getElementById('update-server')
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [hash, settings, canEdit]);

  const choiceOf = (x: UpdateServer): ServerChoice =>
    !x.server ? 'off' : x.server === x.github ? 'github' : 'custom';
  const server =
    choice === 'off' ? null : choice === 'github' ? settings?.github : url;
  const effectiveSigned = choice !== 'custom' || signed;
  const valid = choice !== 'custom' || SERVER.test(url);
  const unchanged =
    !!settings &&
    (server ?? null) === settings.server &&
    (server === null || effectiveSigned === settings.signed);

  return (
    <Row
      id="update-server"
      highlight={highlight}
      label="Hyparvisor updates"
      hint="Where the system update gets new versions of Hyparvisor"
      canEdit={canEdit && settings !== null}
      editing={editor.editing}
      onEdit={() => {
        setChoice(choiceOf(settings!));
        setUrl(
          settings!.server && settings!.server !== settings!.github
            ? settings!.server
            : ''
        );
        setSigned(settings!.signed);
        editor.open();
      }}
      value={
        settings ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {!settings.server ? (
              <span className="text-muted-foreground">
                Off, Hyparvisor is updated by hand
              </span>
            ) : settings.server === settings.github ? (
              <span>GitHub releases</span>
            ) : (
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                {savedAs(settings.server, settings.signed) && (
                  <span className="font-medium">
                    {savedAs(settings.server, settings.signed)!.name}
                  </span>
                )}
                <span className="break-all font-mono">{settings.server}</span>
              </span>
            )}
            {settings.server &&
              (settings.signed ? (
                <Pill tone="ok" dot>
                  Signed packages only
                </Pill>
              ) : (
                <Pill
                  tone="attention"
                  title="Packages are installed without checking their signature."
                >
                  Unsigned test builds
                </Pill>
              ))}
          </div>
        ) : (
          <span className="text-muted-foreground">…</span>
        )
      }
      editor={
        <>
          <div
            className="flex flex-wrap gap-1.5"
            role="radiogroup"
            aria-label="Update server"
          >
            {SERVER_CHOICES.map((x) => (
              <Button
                key={x.value}
                type="button"
                size="sm"
                variant="outline"
                role="radio"
                aria-checked={choice === x.value}
                className={cn(
                  choice === x.value &&
                    'border-foreground ring-1 ring-foreground'
                )}
                onClick={() => setChoice(x.value)}
              >
                {x.label}
              </Button>
            ))}
          </div>
          {choice === 'custom' && (
            <>
              {settings && settings.saved.length > 0 && (
                <fieldset className="flex flex-wrap gap-1.5">
                  <legend className="sr-only">Saved servers</legend>
                  {settings.saved.map((x) => {
                    const active = x.url === url && x.signed === signed;
                    return (
                      <span
                        key={x.name}
                        className={cn(
                          'inline-flex items-stretch overflow-hidden rounded-md border bg-background text-sm',
                          active && 'border-foreground ring-1 ring-foreground'
                        )}
                      >
                        <button
                          type="button"
                          className="flex items-center gap-1.5 px-2.5 py-1 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title={`${x.url}${x.signed ? '' : ', unsigned test builds'}`}
                          aria-pressed={active}
                          onClick={() => {
                            setUrl(x.url);
                            setSigned(x.signed);
                          }}
                        >
                          <Star
                            className={cn(
                              'h-3.5 w-3.5',
                              active ? 'fill-current' : 'text-muted-foreground'
                            )}
                          />
                          {x.name}
                        </button>
                        <button
                          type="button"
                          className="flex items-center border-l px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                          aria-label={`Delete the saved server ${x.name}`}
                          title="Delete"
                          disabled={savedBusy}
                          onClick={() => deleteSaved(x.name)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    );
                  })}
                </fieldset>
              )}
              <Label htmlFor="system-update-server" className="sr-only">
                Server address
              </Label>
              <Input
                id="system-update-server"
                className="max-w-md font-mono"
                placeholder="http://build-machine:3000"
                value={url}
                autoFocus
                onChange={(e) => setUrl(e.target.value.trim())}
              />
              <div className="flex items-center gap-2">
                <Switch
                  id="system-update-unsigned"
                  checked={!signed}
                  onCheckedChange={(x) => setSigned(!x)}
                />
                <Label htmlFor="system-update-unsigned">
                  Accept unsigned test builds
                </Label>
              </div>
              {valid &&
                url &&
                (savedAs(url, signed) ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Star className="h-3.5 w-3.5 fill-current" />
                    Saved as {savedAs(url, signed)!.name}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Label
                      htmlFor="system-update-save-name"
                      className="sr-only"
                    >
                      Name for this server
                    </Label>
                    <Input
                      id="system-update-save-name"
                      className="h-8 max-w-[14rem]"
                      placeholder="Name, e.g. Dev"
                      maxLength={40}
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          saveCurrent();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!saveName.trim() || savedBusy}
                      onClick={saveCurrent}
                    >
                      {savedBusy ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Star className="mr-1.5 h-4 w-4" />
                      )}
                      Save for later
                    </Button>
                  </div>
                ))}
              {savedError && (
                <p className="text-xs text-destructive" role="alert">
                  {savedError}
                </p>
              )}
            </>
          )}
          <p className="max-w-prose text-xs text-muted-foreground">
            {choice === 'off'
              ? 'Hyparvisor stays at its version until you install a new package by hand.'
              : choice === 'github'
                ? 'The system update installs the latest release, signed by its workflow.'
                : !valid && url
                  ? 'Enter an http or https address, such as http://build-machine:3000 for bun run serve.'
                  : signed
                    ? 'A pacman repository [hyparvisor], such as bun run serve on a build machine. Its packages must be signed by a key this host trusts.'
                    : 'Packages are installed as root without checking their signature: whoever controls the server or the network in between can take over the host. Use this only for test builds.'}{' '}
            {choice !== 'off' &&
              'While the server cannot be reached, the system is updated without it and Hyparvisor stays at its version.'}
          </p>
        </>
      }
      saving={editor.saving}
      error={editor.error}
      onCancel={() => {
        setHighlight(false);
        editor.close();
      }}
      onSave={() =>
        editor.save(async () => {
          setSettings(
            await client.host.setUpdateServer.mutate({
              server: server ?? null,
              signed: effectiveSigned,
            })
          );
          setHighlight(false);
          // The updates now include Hyparvisor, or no longer do.
          checkUpdates();
        })
      }
      saveDisabled={!valid || unchanged}
    />
  );
}
