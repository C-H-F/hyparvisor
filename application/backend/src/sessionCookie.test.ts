import { describe, expect, test } from 'bun:test';
import {
  isHttps,
  readCookie,
  sessionCookie,
  sessionFromRequest,
} from './sessionCookie.js';

describe('sessionCookie', () => {
  test('reads a cookie among others', () => {
    expect(
      readCookie('a=1; hyparvisor_session=abc; b=2', 'hyparvisor_session')
    ).toBe('abc');
    expect(readCookie('xhyparvisor_session=abc', 'hyparvisor_session')).toBe(
      null
    );
    expect(readCookie(undefined, 'x')).toBe(null);
  });

  test('takes the cookie only together with the client header', () => {
    const cookie = 'hyparvisor_session=abc';
    expect(sessionFromRequest({ cookie })).toBe(null);
    expect(sessionFromRequest({ cookie, 'x-hyparvisor-client': 'web' })).toBe(
      'abc'
    );
    expect(sessionFromRequest({ authorization: 'Bearer xyz', cookie })).toBe(
      'xyz'
    );
    expect(sessionFromRequest({ authorization: 'xyz' })).toBe('xyz');
  });

  test('marks the cookie Secure behind HTTPS only', () => {
    expect(isHttps(false, {})).toBe(false);
    expect(isHttps(false, { 'x-forwarded-proto': 'https' })).toBe(true);
    expect(isHttps(true, {})).toBe(true);
    const end = new Date(Date.UTC(2026, 10, 23, 12));
    expect(sessionCookie('abc', end, true)).toBe(
      'hyparvisor_session=abc; Path=/; HttpOnly; SameSite=Strict; Expires=Mon, 23 Nov 2026 12:00:00 GMT; Secure'
    );
    expect(sessionCookie(null, null, false)).toBe(
      'hyparvisor_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'
    );
  });
});
