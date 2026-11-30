import type { HostMessage } from './host-status';

// Whether the server has a newer interface than the one running in this
// tab, e.g. after Hyparvisor was updated. Every build names its script
// after its content (assets/index-<hash>.js); index.html, which the server
// always delivers fresh, names the one that is installed.

export const NEW_VERSION_KIND = 'new-version';

const BUNDLE = /\/assets\/index-[\w-]+\.js/;

// The script of this tab; null in the development server, which has none.
function runningBundle() {
  for (const script of document.querySelectorAll('script[src]')) {
    const match = BUNDLE.exec((script as HTMLScriptElement).src);
    if (match) return match[0];
  }
  return null;
}

async function installedBundle() {
  const response = await fetch('/', { cache: 'no-store' });
  if (!response.ok) return null;
  return BUNDLE.exec(await response.text())?.[0] ?? null;
}

const running = runningBundle();

// Whether the server has another interface than this tab.
export async function isNewVersionInstalled() {
  if (!running) return false;
  const installed = await installedBundle().catch(() => null);
  return !!installed && installed !== running;
}

// A message for the header, or null while this tab is up to date.
export async function newVersionMessage(): Promise<HostMessage | null> {
  if (!(await isNewVersionInstalled())) return null;
  return {
    id: NEW_VERSION_KIND,
    kind: NEW_VERSION_KIND,
    severity: 'info',
    title: 'A new version of Hyparvisor is installed',
    text: 'This page still shows the version it was opened with. Reload it to use the new one.',
    link: null,
    time: null,
  };
}
