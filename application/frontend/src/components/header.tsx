import { useSession } from '@/context/appContext';
import { client } from '@/trpc-client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/shadcn/ui/button';
import {
  ArrowRight,
  CloudDownload,
  FolderX,
  HardDrive,
  History,
  Inbox,
  Info,
  LifeBuoy,
  LogOut,
  type LucideIcon,
  Mail,
  MonitorX,
  PackageOpen,
  PackageX,
  PowerIcon,
  RefreshCw,
  Timer,
  User,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { type HostMessage, useHostMessages } from '@/lib/host-status';
import { NEW_VERSION_KIND } from '@/lib/new-version';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from './shadcn/ui/hover-card';
import { Avatar, AvatarFallback } from './shadcn/ui/avatar';

type SessionInfo = Awaited<ReturnType<typeof client.user.getSessionInfo.query>>;
type Message = HostMessage;

const messageIcons: Record<string, LucideIcon> = {
  updates: PackageOpen,
  [NEW_VERSION_KIND]: RefreshCw,
  'app-updates': CloudDownload,
  'update-failed': PackageX,
  reboot: PowerIcon,
  'boot-fallback': LifeBuoy,
  disk: HardDrive,
  storage: FolderX,
  'vm-crashed': MonitorX,
};

const severityStyles: Record<Message['severity'], string> = {
  info: 'bg-sky-500/15 text-sky-500',
  warning: 'bg-yellow-500/15 text-yellow-500',
  error: 'bg-red-500/15 text-red-500',
};

// Below this, a badge at the account button points to "Extend session".
const WARN_BEFORE = 2 * 60 * 60 * 1000;
// Opening a page extends the session, but at most this often.
const EXTEND_INTERVAL = 60 * 1000;
let lastExtend = 0;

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
  const { setLoggedIn } = useSession();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [extending, setExtending] = useState(false);
  const messages = useHostMessages() ?? [];
  const { pathname } = useLocation();

  // Opening a page counts as activity and extends the session.
  useEffect(() => {
    (async () => {
      try {
        if (Date.now() - lastExtend > EXTEND_INTERVAL) {
          lastExtend = Date.now();
          await client.user.extend.mutate();
        }
        setInfo(await client.user.getSessionInfo.query());
        setNow(Date.now());
      } catch {
        setLoggedIn(false);
      }
    })();
  }, [pathname]);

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
    if (remaining <= 0) setLoggedIn(false);
  }, [remaining <= 0]);

  const extend = useCallback(async () => {
    setExtending(true);
    try {
      const end = await client.user.extend.mutate();
      if (end) setInfo((x) => (x ? { ...x, sessionEnd: +new Date(end) } : x));
      lastExtend = Date.now();
      setNow(Date.now());
    } finally {
      setExtending(false);
    }
  }, []);

  const logout = async () => {
    try {
      await client.user.logout.mutate();
    } catch {}
    setLoggedIn(false);
  };

  const warn = remaining < WARN_BEFORE;

  return (
    <header className="mb-5 flex h-24 flex-row-reverse items-center p-2">
      <img
        src="/hyparvisor.svg"
        alt="Hyparvisor"
        className="ml-3 mr-5 h-16 w-16 sm:hidden"
      />

      <HoverCard openDelay={100}>
        <HoverCardTrigger asChild>
          <Button
            variant="link"
            className="relative"
            aria-label={warn ? 'Account (session ends soon)' : 'Account'}
          >
            <Avatar>
              <AvatarFallback className="bg-yellow-500 text-black">
                <User className="h-8 w-8" />
              </AvatarFallback>
            </Avatar>
            {warn && (
              <span
                className="absolute right-1.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-black ring-2 ring-background"
                title={
                  info
                    ? `Session ends ${formatRelative(info.sessionEnd, now)}`
                    : undefined
                }
              >
                <Timer className="h-3.5 w-3.5" />
              </span>
            )}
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
              messages.length ? `Messages (${messages.length} new)` : 'Messages'
            }
          >
            <Mail className="h-8 w-8 dark:text-gray-300" />
            {messages.length > 0 && (
              <span
                className={
                  'absolute right-1.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-semibold ring-2 ring-background ' +
                  (messages.some((x) => x.severity === 'error')
                    ? 'bg-red-600 text-white'
                    : 'bg-yellow-500 text-black')
                }
              >
                {messages.length > 9 ? '9+' : messages.length}
              </span>
            )}
          </Button>
        </HoverCardTrigger>
        <HoverCardContent align="end" className="mr-2 w-96 p-0">
          <div className="flex items-center justify-between px-4 py-3">
            <p className="font-medium">Messages</p>
            {messages.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {messages.length} new
              </span>
            )}
          </div>
          {messages.length > 0 ? (
            <ul className="max-h-[28rem] overflow-y-auto">
              {messages.map((x) => (
                <li key={x.id} className="border-t">
                  <MessageItem message={x} now={now} />
                </li>
              ))}
            </ul>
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

function MessageItem({ message, now }: { message: Message; now: number }) {
  const Icon = messageIcons[message.kind] ?? Info;
  const content = (
    <>
      <span
        className={
          'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ' +
          severityStyles[message.severity]
        }
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{message.title}</p>
        {message.text && (
          <p className="line-clamp-3 text-xs text-muted-foreground">
            {message.text}
          </p>
        )}
        {message.time !== null && (
          <p
            className="mt-1 text-xs text-muted-foreground"
            title={dateFormat.format(message.time)}
          >
            {formatRelative(message.time, now)}
          </p>
        )}
      </div>
    </>
  );
  // Loads the new version of the interface.
  if (message.kind === NEW_VERSION_KIND)
    return (
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="group flex w-full gap-3 px-4 py-3 text-left hover:bg-accent"
      >
        {content}
        <RefreshCw className="mt-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:rotate-45" />
      </button>
    );
  if (!message.link)
    return <div className="flex gap-3 px-4 py-3">{content}</div>;
  return (
    <Link
      to={message.link}
      className="group flex gap-3 px-4 py-3 hover:bg-accent"
    >
      {content}
      <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
