import { useSession } from '@/context/appContext';
import { client } from '@/trpc-client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/shadcn/ui/button';
import {
  ArrowRight,
  History,
  Inbox,
  LogOut,
  Mail,
  PackageOpen,
  RefreshCw,
  Timer,
  User,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from './shadcn/ui/hover-card';
import { Avatar, AvatarFallback } from './shadcn/ui/avatar';

type SessionInfo = Awaited<ReturnType<typeof client.user.getSessionInfo.query>>;
type UpdateSummary = Awaited<
  ReturnType<typeof client.system.getUpdateSummary.query>
>;

// Below this, the remaining session time is highlighted.
const WARN_BEFORE = 10 * 60 * 1000;

const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const dateFormat = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

// "in 5 minutes", "3 days ago", ... in the largest fitting unit.
function formatRelative(target: number, now: number) {
  const diff = target - now;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 24 * 60 * 60 * 1000],
    ['hour', 60 * 60 * 1000],
    ['minute', 60 * 1000],
  ];
  for (const [unit, size] of units)
    if (Math.abs(diff) >= size)
      return relativeFormat.format(Math.trunc(diff / size), unit);
  return diff >= 0 ? 'in less than a minute' : 'just now';
}

// "Firefox on Linux" from a user agent string.
function describeAgent(agent: string) {
  const browsers: [RegExp, string][] = [
    [/Edg\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/Firefox\//, 'Firefox'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ];
  const systems: [RegExp, string][] = [
    [/Android/, 'Android'],
    [/iPhone|iPad/, 'iOS'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'macOS'],
    [/Linux/, 'Linux'],
  ];
  const browser = browsers.find(([pattern]) => pattern.test(agent))?.[1];
  const system = systems.find(([pattern]) => pattern.test(agent))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? 'Unknown browser';
}

export default function Header() {
  const { setSessionToken } = useSession();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [extending, setExtending] = useState(false);
  const [updates, setUpdates] = useState<UpdateSummary | null>(null);

  // The server caches the check, so this is cheap on every page load.
  useEffect(() => {
    client.system.getUpdateSummary
      .query()
      .then(setUpdates)
      .catch(() => {});
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setInfo(await client.user.getSessionInfo.query());
      } catch {
        setSessionToken(null);
      }
    })();
  }, []);

  // Seconds matter only shortly before the session ends.
  const remaining = info ? info.sessionEnd - now : Infinity;
  useEffect(() => {
    const timer = setInterval(
      () => setNow(Date.now()),
      remaining < 2 * 60 * 1000 ? 1000 : 30 * 1000
    );
    return () => clearInterval(timer);
  }, [remaining < 2 * 60 * 1000]);

  // The server rejects the session from now on anyway.
  useEffect(() => {
    if (remaining <= 0) setSessionToken(null);
  }, [remaining <= 0]);

  const extend = useCallback(async () => {
    setExtending(true);
    try {
      const end = await client.user.extend.mutate();
      if (end) setInfo((x) => (x ? { ...x, sessionEnd: +new Date(end) } : x));
      setNow(Date.now());
    } finally {
      setExtending(false);
    }
  }, []);

  const logout = async () => {
    try {
      await client.user.logout.mutate();
    } catch {}
    setSessionToken(null);
  };

  const warn = remaining < WARN_BEFORE;
  const messageCount = updates && updates.count > 0 ? 1 : 0;

  return (
    <header className="mb-5 flex h-24 flex-row-reverse items-center p-2">
      <img
        src="/hyparvisor.svg"
        alt="Hyparvisor"
        className="ml-3 mr-5 h-16 w-16"
      />

      <HoverCard openDelay={100}>
        <HoverCardTrigger asChild>
          <Button variant="link" aria-label="Account">
            <Avatar>
              <AvatarFallback className="bg-yellow-500 text-black">
                <User className="h-8 w-8" />
              </AvatarFallback>
            </Avatar>
          </Button>
        </HoverCardTrigger>
        <HoverCardContent align="end" className="mr-5 w-80 p-0">
          <div className="flex items-center gap-3 p-4">
            <Avatar className="h-10 w-10">
              <AvatarFallback className="bg-yellow-500 font-semibold uppercase text-black">
                {info?.email.charAt(0) ?? '?'}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate font-medium">{info?.email ?? '…'}</p>
              <p className="text-xs text-muted-foreground">{info?.role}</p>
            </div>
          </div>

          <dl className="space-y-2 border-t px-4 py-3 text-sm">
            <div className="flex items-center gap-2">
              <Timer className="h-4 w-4 shrink-0 text-muted-foreground" />
              <dt className="text-muted-foreground">Session ends</dt>
              <dd
                className={
                  'ml-auto ' + (warn ? 'font-medium text-amber-500' : '')
                }
                title={info ? dateFormat.format(info.sessionEnd) : undefined}
              >
                {info ? formatRelative(info.sessionEnd, now) : '…'}
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 shrink-0 text-muted-foreground" />
              <dt className="text-muted-foreground">Previous login</dt>
              <dd
                className="ml-auto text-right"
                title={
                  info?.previousLogin
                    ? `${dateFormat.format(info.previousLogin.begin)}\n${info.previousLogin.agent}`
                    : undefined
                }
              >
                {!info
                  ? '…'
                  : info.previousLogin
                    ? formatRelative(info.previousLogin.begin, now)
                    : 'First login'}
              </dd>
            </div>
            {info?.previousLogin && (
              <p className="text-right text-xs text-muted-foreground">
                {describeAgent(info.previousLogin.agent)}
              </p>
            )}
          </dl>

          <div className="flex gap-2 border-t p-3">
            <Button
              variant="outline"
              size="sm"
              className="flex-1"
              disabled={!info || extending}
              onClick={extend}
            >
              <RefreshCw
                className={'mr-2 h-4 w-4 ' + (extending ? 'animate-spin' : '')}
              />
              Extend session
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="flex-1"
              onClick={logout}
            >
              <LogOut className="mr-2 h-4 w-4" />
              Log out
            </Button>
          </div>
        </HoverCardContent>
      </HoverCard>

      <HoverCard openDelay={100}>
        <HoverCardTrigger asChild>
          <Button
            variant="link"
            className="relative"
            aria-label={
              messageCount
                ? `Messages (${messageCount} new)`
                : 'Messages'
            }
          >
            <Mail className="h-8 w-8 dark:text-gray-300" />
            {messageCount > 0 && (
              <span className="absolute right-1.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-yellow-500 px-1 text-xs font-semibold text-black ring-2 ring-background">
                {messageCount > 9 ? '9+' : messageCount}
              </span>
            )}
          </Button>
        </HoverCardTrigger>
        <HoverCardContent align="end" className="mr-2 w-80 p-0">
          <div className="flex items-center justify-between px-4 py-3">
            <p className="font-medium">Messages</p>
            {messageCount > 0 && (
              <span className="text-xs text-muted-foreground">
                {messageCount} new
              </span>
            )}
          </div>
          {updates && updates.count > 0 ? (
            <Link
              to="/system/update"
              className="group flex gap-3 border-t px-4 py-3 hover:bg-accent"
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-yellow-500/15 text-yellow-500">
                <PackageOpen className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {updates.count === 1
                    ? '1 update available'
                    : `${updates.count} updates available`}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {updates.packages.join(', ')}
                  {updates.count > updates.packages.length ? ', …' : ''}
                </p>
                {updates.checkedAt && (
                  <p
                    className="mt-1 text-xs text-muted-foreground"
                    title={dateFormat.format(updates.checkedAt)}
                  >
                    Checked {formatRelative(updates.checkedAt, now)}
                  </p>
                )}
              </div>
              <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          ) : (
            <div className="flex flex-col items-center gap-2 border-t px-4 py-6 text-center text-sm text-muted-foreground">
              <Inbox className="h-6 w-6" />
              <p>You're all caught up.</p>
            </div>
          )}
        </HoverCardContent>
      </HoverCard>
    </header>
  );
}
