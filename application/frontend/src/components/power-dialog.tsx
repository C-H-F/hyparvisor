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
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';

export type PowerAction = 'reboot' | 'poweroff';

type Phase = 'confirm' | 'sending' | 'restarting' | 'off' | 'error';

const POLL_INTERVAL = 3000;
const RESTART_TIMEOUT = 10 * 60 * 1000;
// Powering off has to be confirmed by typing this word.
const POWEROFF_WORD = 'shutdown';

const texts = {
  reboot: { verb: 'Restart', title: 'Restart the host?' },
  poweroff: { verb: 'Power off', title: 'Power off the host?' },
};

// Confirms a reboot or power off. After a reboot it waits until the host
// answers again and reloads the page.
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

  useEffect(() => {
    if (!action) return;
    setPhase('confirm');
    setError('');
    setTyped('');
    client.vm.list
      .query()
      .then((vms) =>
        setRunningVms(vms.filter((x) => x.state === 'running').map((x) => x.name))
      )
      .catch(() => setRunningVms([]));
  }, [action]);

  // Reload once the host was gone and answers again.
  useEffect(() => {
    if (phase !== 'restarting') return;
    let wentDown = false;
    const started = Date.now();
    const timer = setInterval(async () => {
      try {
        await client.system.getHostInfo.query();
        if (wentDown) window.location.reload();
      } catch {
        wentDown = true;
      }
      if (Date.now() - started > RESTART_TIMEOUT) {
        clearInterval(timer);
        setError('The host did not come back within 10 minutes.');
        setPhase('error');
      }
    }, POLL_INTERVAL);
    return () => clearInterval(timer);
  }, [phase]);

  if (!action) return null;
  const { verb, title } = texts[action];
  const name = hostname ?? 'the host';

  const confirm = async () => {
    // Without the confirmation word, powering off is cancelled.
    if (action === 'poweroff' && typed.trim() !== POWEROFF_WORD) {
      onClose();
      return;
    }
    setPhase('sending');
    try {
      await client.system.power.mutate({ action });
      setPhase(action === 'reboot' ? 'restarting' : 'off');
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
              <DialogDescription>
                {action === 'reboot'
                  ? `${name} restarts. The web interface is unavailable until it is back.`
                  : `${name} shuts down. It can only be started again on the machine itself or through its remote management.`}
              </DialogDescription>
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
                  autoComplete="off"
                  autoFocus
                  spellCheck={false}
                  value={typed}
                  disabled={busy}
                  onChange={(event) => setTyped(event.target.value)}
                />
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
