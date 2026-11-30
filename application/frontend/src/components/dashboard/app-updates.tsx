import { Button } from '@/components/shadcn/ui/button';
import { useHostStore } from '@/lib/host-status';
import { client } from '@/trpc-client';
import { CloudDownload, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

type UpdateServer = Awaited<
  ReturnType<typeof client.host.getUpdateServer.query>
>;

const errorText = (exc: unknown) =>
  (exc as { message?: string })?.message ?? String(exc);

// Asks once whether the system update should also update Hyparvisor, until
// an administrator chose a server or to keep it off. Both are final; the
// setting on the system page changes them later.
export function AppUpdatesCard() {
  const [settings, setSettings] = useState<UpdateServer | null>(null);
  const [administrator, setAdministrator] = useState(false);
  const [saving, setSaving] = useState<'github' | 'off' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadMessages = useHostStore((x) => x.loadMessages);
  const checkUpdates = useHostStore((x) => x.checkUpdates);

  const load = () =>
    client.host.getUpdateServer.query().then(setSettings, () => {});
  useEffect(() => {
    load();
    client.user.getSessionInfo
      .query()
      .then((x) => setAdministrator(x.role === 'Administrator'))
      .catch(() => {});
  }, []);

  if (!settings || settings.decided) return null;

  const choose = async (choice: 'github' | 'off') => {
    setSaving(choice);
    setError(null);
    try {
      setSettings(
        await client.host.setUpdateServer.mutate({
          server: choice === 'github' ? settings.github : null,
          signed: true,
        })
      );
      await loadMessages(0);
      if (choice === 'github') checkUpdates();
    } catch (exc) {
      setError(errorText(exc));
    } finally {
      setSaving(null);
    }
  };

  const master = settings.master ?? '<master fingerprint>';
  return (
    <section
      className="dash-card dash-full app-updates"
      aria-labelledby="app-updates"
    >
      <div className="flex flex-wrap items-start gap-4">
        <span className="app-updates__icon" aria-hidden="true">
          <CloudDownload className="h-6 w-6" />
        </span>
        <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1.5">
          <h2 id="app-updates" className="text-base font-semibold">
            Keep Hyparvisor up to date
          </h2>
          <p className="max-w-prose text-sm text-[var(--dash-mute)]">
            The system update can install new versions of Hyparvisor along with
            the other packages, with the same snapshot beforehand. Choose where
            they come from. You can change it later under System → Settings.
          </p>
          {settings.githubKey === 'missing-subkey' && (
            <p className="max-w-prose text-sm">
              This host does not know the signing key of the GitHub releases
              yet, so pacman would refuse their packages. Fetch it on the host
              with{' '}
              <code className="dash-mono break-all text-xs">
                sudo pacman-key --refresh-keys {master}
              </code>{' '}
              and check again.
            </p>
          )}
          {settings.githubKey === 'untrusted' && (
            <p className="max-w-prose text-sm">
              This host does not trust the key Hyparvisor packages are signed
              with, so pacman would refuse the GitHub releases. Hosts installed
              with setup.sh trust it. Otherwise import{' '}
              <code className="dash-mono text-xs">keys/hyparvisor.asc</code>{' '}
              with{' '}
              <code className="dash-mono break-all text-xs">
                sudo pacman-key --add hyparvisor.asc && sudo pacman-key
                --lsign-key {master}
              </code>{' '}
              and check again.
            </p>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        {administrator ? (
          <div className="flex flex-wrap items-center gap-2">
            {settings.githubKey === 'trusted' ? (
              <Button disabled={!!saving} onClick={() => choose('github')}>
                {saving === 'github' && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Enable updates from GitHub
              </Button>
            ) : (
              <Button variant="outline" disabled={!!saving} onClick={load}>
                Check again
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link to="/system#update-server">Choose a server…</Link>
            </Button>
            <Button
              variant="ghost"
              disabled={!!saving}
              onClick={() => choose('off')}
            >
              {saving === 'off' && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Keep off
            </Button>
          </div>
        ) : (
          <p className="dash-label self-center">
            An administrator can turn this on.
          </p>
        )}
      </div>
    </section>
  );
}
