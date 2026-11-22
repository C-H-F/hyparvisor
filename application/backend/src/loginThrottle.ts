import { isIP } from 'node:net';

// Slows down guessing passwords. The first three failed logins of a user
// from an address are free; after that every further attempt has to wait
// one minute more than the one before, up to an hour. While waiting, the
// password is not even checked, so guessing does not go on in the
// meantime. A successful login, or a day without attempts, forgets the
// failures.
//
// Per user and address: an attacker elsewhere does not lock out the owner.
// The failures are kept in memory only and start over with the service.

export const FREE_ATTEMPTS = 3;
const STEP = 60 * 1000;
const MAX_WAIT = 60 * 60 * 1000;
const FORGET_AFTER = 24 * 60 * 60 * 1000;

type Failures = { count: number; last: number };

export class LoginThrottle {
  private failures = new Map<string, Failures>();
  constructor(private now: () => number = Date.now) {}

  private key(user: string, address: string) {
    return `${user.toLowerCase()}\n${address}`;
  }

  // Milliseconds until the next attempt is allowed, 0 if it is.
  wait(user: string, address: string) {
    const key = this.key(user, address);
    const entry = this.failures.get(key);
    if (!entry) return 0;
    const now = this.now();
    if (now - entry.last > FORGET_AFTER) {
      this.failures.delete(key);
      return 0;
    }
    if (entry.count < FREE_ATTEMPTS) return 0;
    const delay = Math.min((entry.count - FREE_ATTEMPTS + 1) * STEP, MAX_WAIT);
    return Math.max(0, entry.last + delay - now);
  }

  fail(user: string, address: string) {
    const key = this.key(user, address);
    const count = (this.failures.get(key)?.count ?? 0) + 1;
    this.failures.set(key, { count, last: this.now() });
    // Old entries would pile up when many addresses try.
    if (this.failures.size > 10000) this.forgetOld();
  }

  succeed(user: string, address: string) {
    this.failures.delete(this.key(user, address));
  }

  private forgetOld() {
    const now = this.now();
    for (const [key, entry] of this.failures)
      if (now - entry.last > FORGET_AFTER) this.failures.delete(key);
  }
}

export const loginThrottle = new LoginThrottle();

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

// The address of the client. Behind a reverse proxy on the same host, every
// request comes from localhost, so the address the proxy added last to
// X-Forwarded-For is used. From anywhere else the header could be made up
// and is ignored.
export function clientAddress(
  peer: string | undefined,
  forwardedFor: string | string[] | undefined
) {
  const direct = peer ?? 'unknown';
  if (!LOOPBACK.test(direct)) return direct;
  const header = Array.isArray(forwardedFor)
    ? forwardedFor.join(',')
    : forwardedFor;
  const last = header?.split(',').pop()?.trim();
  return last && isIP(last) ? last : direct;
}

// "5 minutes", "1 minute" for the message of a refused login.
export function waitText(ms: number) {
  const minutes = Math.ceil(ms / STEP);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
