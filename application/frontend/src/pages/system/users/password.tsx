import StandardLayout from '@/components/layout/standard-layout';
import { Button } from '@/components/shadcn/ui/button';
import { Input } from '@/components/shadcn/ui/input';
import { Label } from '@/components/shadcn/ui/label';
import { createPasswordHash } from '@/lib/app-utils';
import { cn } from '@/lib/shadcn-utils';
import { client } from '@/trpc-client';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

const MIN_LENGTH = 8;
const DAY = 24 * 60 * 60 * 1000;

// When a new password has to be chosen again, in days; null: never.
const EXPIRATIONS: { days: number | null; label: string }[] = [
  { days: null, label: 'Never' },
  { days: 90, label: 'After 90 days' },
  { days: 365, label: 'After 1 year' },
];

// The messages of the backend, in the words of this page.
function errorText(exc: unknown) {
  const message = (exc as { message?: string })?.message ?? String(exc);
  if (/invalid username or password/i.test(message))
    return 'The current password is not correct.';
  if (/must not match the previous/i.test(message))
    return 'The new password must be different from the current one.';
  return message;
}

// Changes the password of a user, who confirms it with the current one.
export function Password() {
  const { id = '' } = useParams();
  const username = id;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [expiration, setExpiration] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const rules = [
    {
      ok: next.length >= MIN_LENGTH,
      text: `At least ${MIN_LENGTH} characters`,
    },
    {
      ok: next !== '' && next !== current,
      text: 'Different from the current password',
    },
    { ok: next !== '' && next === repeat, text: 'Both entries match' },
  ];
  const valid = current !== '' && rules.every((x) => x.ok);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      await client.user.login.mutate({
        email: username,
        password: await createPasswordHash(username, current),
        newPassword: await createPasswordHash(username, next),
        passwordExpiration:
          expiration === null
            ? undefined
            : new Date(Date.now() + expiration * DAY).toISOString(),
        agent: navigator.userAgent,
      });
      setDone(true);
    } catch (exc) {
      setError(errorText(exc));
    } finally {
      setSaving(false);
    }
  };

  return (
    <StandardLayout>
      <div className="flex max-w-xl flex-col gap-6">
        <Link
          to="/system/users"
          className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Users
        </Link>
        <header className="flex items-start gap-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted">
            <KeyRound className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold">Change password</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              For <span className="font-mono text-foreground">{username}</span>.
              Confirm the change with the current password.
            </p>
          </div>
        </header>

        {done ? (
          <div className="flex flex-col items-start gap-4 rounded-lg border bg-card p-6">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-6 w-6 text-cyan-700 dark:text-cyan-400" />
              <p className="font-medium">The password was changed.</p>
            </div>
            <p className="text-sm text-muted-foreground">
              Use it from the next login on.
              {expiration !== null &&
                ` It has to be changed again after ${expiration} days.`}
            </p>
            <Button asChild variant="outline">
              <Link to="/system/users">Back to users</Link>
            </Button>
          </div>
        ) : (
          <form
            onSubmit={submit}
            className="flex flex-col divide-y rounded-lg border bg-card"
          >
            <div className="flex flex-col gap-2 p-5">
              <Label htmlFor="password-current">Current password</Label>
              <PasswordInput
                id="password-current"
                value={current}
                onChange={setCurrent}
                autoComplete="current-password"
                autoFocus
              />
            </div>

            <div className="flex flex-col gap-4 p-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="password-new">New password</Label>
                <PasswordInput
                  id="password-new"
                  value={next}
                  onChange={setNext}
                  autoComplete="new-password"
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="password-repeat">Repeat the new password</Label>
                <PasswordInput
                  id="password-repeat"
                  value={repeat}
                  onChange={setRepeat}
                  autoComplete="new-password"
                />
              </div>
              <ul className="flex flex-col gap-1.5 text-sm" aria-live="polite">
                {rules.map((x) => (
                  <li
                    key={x.text}
                    className={cn(
                      'flex items-center gap-2',
                      x.ok
                        ? 'text-cyan-700 dark:text-cyan-400'
                        : 'text-muted-foreground'
                    )}
                  >
                    {x.ok ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                    {x.text}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-2 p-5">
              <p className="text-sm font-medium" id="password-expiration">
                Ask for a new password
              </p>
              <div
                className="flex flex-wrap gap-1.5"
                role="radiogroup"
                aria-labelledby="password-expiration"
              >
                {EXPIRATIONS.map((x) => {
                  const checked = expiration === x.days;
                  return (
                    <Button
                      key={x.label}
                      type="button"
                      size="sm"
                      variant="outline"
                      role="radio"
                      aria-checked={checked}
                      className={cn(
                        checked && 'border-foreground ring-1 ring-foreground'
                      )}
                      onClick={() => setExpiration(x.days)}
                    >
                      {x.label}
                    </Button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {expiration === null
                  ? 'The password stays valid until it is changed.'
                  : `After ${expiration} days, the login asks for a new password.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 p-5">
              {error && (
                <p className="mr-auto text-sm text-destructive" role="alert">
                  {error}
                </p>
              )}
              <Button asChild variant="ghost" type="button">
                <Link to="/system/users">Cancel</Link>
              </Button>
              <Button type="submit" disabled={!valid || saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Change password
              </Button>
            </div>
          </form>
        )}
      </div>
    </StandardLayout>
  );
}

// A password field with a button that shows what was typed.
function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  autoFocus,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative max-w-sm">
      <Input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        className="pr-10"
      />
      <button
        type="button"
        onClick={() => setVisible((x) => !x)}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground"
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}
