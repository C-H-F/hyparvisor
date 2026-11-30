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
import { cn } from '@/lib/shadcn-utils';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

// retry and restore repair the main system while running from a boot
// snapshot, both reboot afterwards.
export type PowerAction = 'reboot' | 'poweroff' | 'retry' | 'restore';

type Phase = 'confirm' | 'sending' | 'restarting' | 'off' | 'error';

const POLL_INTERVAL = 3000;
// A host in the middle of restarting does not answer at all, so a request
// would hang. The browser keeps only a few connections per server; once
// they all hang, later requests never go out, even when the host is back.
const POLL_TIMEOUT = 2500;
const RESTART_TIMEOUT = 10 * 60 * 1000;
// Powering off has to be confirmed by typing this word.
const POWEROFF_WORD = 'shutdown';

const texts: Record<
  PowerAction,
  { verb: string; title: string; text: (name: string) => string }
> = {
  reboot: {
    verb: 'Restart',
    title: 'Restart the host?',
    text: (name) =>
      `${name} restarts. The web interface is unavailable until it is back.`,
  },
  poweroff: {
    verb: 'Power off',
    title: 'Power off the host?',
    text: (name) =>
      `${name} shuts down. It can only be started again on the machine itself or through its remote management.`,
  },
  retry: {
    verb: 'Restart',
    title: 'Try the main system again?',
    text: (name) =>
      `${name} restarts with the main system. If it fails to start again, the host comes back to this snapshot.`,
  },
  restore: {
    verb: 'Use snapshot',
    title: 'Use this snapshot as main system?',
    text: (name) =>
      `The main system is replaced by a copy of this snapshot and ${name} restarts. The broken main system is kept to look for the cause, until the next restore.`,
  },
};

// When the host was started, or null if it does not answer in time. Asked
// directly instead of through the tRPC client, which has no timeout.
async function bootTime() {
  try {
    const response = await fetch('/api/trpc/system.uptime', {
      headers: { 'x-hyparvisor-client': 'web' },
      cache: 'no-store',
      signal: AbortSignal.timeout(POLL_TIMEOUT),
    });
    // An ended session still means the host is back; the reload shows the
    // login. A proxy answers 502 while the host is gone.
    if (response.status === 401) return 'session ended';
    if (!response.ok) return null;
    const since = (await response.json())?.result?.data?.since;
    return typeof since === 'string' ? since : null;
  } catch {
    return null;
  }
}

async function run(action: PowerAction) {
  if (action === 'retry' || action === 'restore')
    await client.system.recover.mutate({ action });
  else await client.system.power.mutate({ action });
}

// Confirms a reboot, power off or repair of the main system. After a reboot
// it waits until the host answers again and reloads the page.
export default function PowerDialog({
  action,
  hostname,
  onClose,
}: {
  action: PowerAction | null;
  hostname: string | null;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('confirm');
  const [error, setError] = useState('');
  const [runningVms, setRunningVms] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  // The confirmation word was typed wrong: the dialog stays open to fix it.
  const [mistyped, setMistyped] = useState(false);
  const confirmInput = useRef<HTMLInputElement>(null);
  // When the host was started before the restart.
  const bootedAt = useRef<string | null>(null);

  useEffect(() => {
    if (!action) return;
    setPhase('confirm');
    setError('');
    setTyped('');
    setMistyped(false);
    client.vm.list
      .query()
      .then((vms) =>
        setRunningVms(
          vms.filter((x) => x.state === 'running').map((x) => x.name)
        )
      )
      .catch(() => setRunningVms([]));
  }, [action]);

  // Reload once the host answers again after it was gone, or tells another
  // start time, in case the restart was quicker than the polling. One
  // request at a time, each with a timeout.
  useEffect(() => {
    if (phase !== 'restarting') return;
    let wentDown = false;
    let active = true;
    const started = Date.now();
    (async () => {
      while (active) {
        const since = await bootTime();
        if (!active) return;
        if (since === null) wentDown = true;
        else if (wentDown || (bootedAt.current && since !== bootedAt.current)) {
          window.location.reload();
          return;
        }
        if (Date.now() - started > RESTART_TIMEOUT) {
          setError('The host did not come back within 10 minutes.');
          setPhase('error');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL));
      }
    })();
    return () => {
      active = false;
    };
  }, [phase]);

  if (!action) return null;
  const { verb, title, text } = texts[action];
  const name = hostname ?? 'the host';

  const confirm = async () => {
    // Powering off needs the confirmation word; a typo can be fixed.
    if (action === 'poweroff' && typed.trim() !== POWEROFF_WORD) {
      setMistyped(true);
      confirmInput.current?.focus();
      confirmInput.current?.select();
      return;
    }
    setPhase('sending');
    try {
      bootedAt.current = await bootTime();
      await run(action);
      setPhase(action === 'poweroff' ? 'off' : 'restarting');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase('error');
    }
  };

  const busy = phase === 'sending' || phase === 'restarting';

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        {(phase === 'confirm' || phase === 'sending') && (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{text(name)}</DialogDescription>
            </DialogHeader>
            {runningVms.length > 0 && (
              <div className="flex gap-3 rounded-md border border-yellow-500/40 bg-yellow-500/10 p-3 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-500" />
                <p>
                  {runningVms.length === 1
                    ? '1 virtual machine is still running: '
                    : `${runningVms.length} virtual machines are still running: `}
                  <b>{runningVms.join(', ')}</b>. Shut them down first,
                  otherwise they are stopped like after a power failure.
                </p>
              </div>
            )}
            {action === 'poweroff' && (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy) confirm();
                }}
              >
                <Label htmlFor="poweroff-confirm">
                  Type <b className="font-mono">{POWEROFF_WORD}</b> to confirm
                </Label>
                <Input
                  id="poweroff-confirm"
                  ref={confirmInput}
                  autoComplete="off"
                  autoFocus
                  spellCheck={false}
                  value={typed}
                  disabled={busy}
                  aria-invalid={mistyped}
                  aria-describedby={mistyped ? 'poweroff-mistyped' : undefined}
                  className={cn(
                    mistyped &&
                      'border-destructive focus-visible:ring-destructive'
                  )}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setMistyped(false);
                  }}
                />
                {mistyped && (
                  <p
                    id="poweroff-mistyped"
                    className="text-sm text-destructive"
                    role="alert"
                  >
                    {typed.trim()
                      ? `“${typed.trim()}” does not match. Type ${POWEROFF_WORD} to power off.`
                      : `Type ${POWEROFF_WORD} to power off.`}
                  </p>
                )}
              </form>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={confirm} disabled={busy}>
                {phase === 'sending' && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                {verb}
              </Button>
            </DialogFooter>
          </>
        )}
        {phase === 'restarting' && (
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin" /> Restarting {name}…
            </DialogTitle>
            <DialogDescription>
              This page reloads as soon as the host answers again.
            </DialogDescription>
          </DialogHeader>
        )}
        {phase === 'off' && (
          <DialogHeader>
            <DialogTitle>{name} is shutting down</DialogTitle>
            <DialogDescription>You can close this page now.</DialogDescription>
          </DialogHeader>
        )}
        {phase === 'error' && (
          <>
            <DialogHeader>
              <DialogTitle>{verb} failed</DialogTitle>
              <DialogDescription>{error}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={onClose}>Close</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
