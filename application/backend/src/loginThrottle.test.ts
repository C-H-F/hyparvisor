import { describe, expect, test } from 'bun:test';
import { clientAddress, LoginThrottle, waitText } from './loginThrottle.js';

const MINUTE = 60 * 1000;

describe('loginThrottle', () => {
  test('lets three attempts through, then waits a minute more each time', () => {
    let now = 0;
    const throttle = new LoginThrottle(() => now);
    for (let i = 0; i < 3; i++) {
      expect(throttle.wait('root', '10.0.0.5')).toBe(0);
      throttle.fail('root', '10.0.0.5');
    }
    expect(throttle.wait('root', '10.0.0.5')).toBe(MINUTE);
    now += MINUTE;
    expect(throttle.wait('root', '10.0.0.5')).toBe(0);
    throttle.fail('root', '10.0.0.5');
    expect(throttle.wait('Root', '10.0.0.5')).toBe(2 * MINUTE);
    // Others are not affected.
    expect(throttle.wait('root', '10.0.0.6')).toBe(0);
    expect(throttle.wait('anna', '10.0.0.5')).toBe(0);
  });

  test('waits at most an hour and forgets after a day or a login', () => {
    let now = 0;
    const throttle = new LoginThrottle(() => now);
    for (let i = 0; i < 100; i++) throttle.fail('root', 'a');
    expect(throttle.wait('root', 'a')).toBe(60 * MINUTE);
    now += 25 * 60 * MINUTE;
    expect(throttle.wait('root', 'a')).toBe(0);
    for (let i = 0; i < 5; i++) throttle.fail('root', 'a');
    throttle.succeed('root', 'a');
    expect(throttle.wait('root', 'a')).toBe(0);
  });

  test('trusts X-Forwarded-For only from a proxy on the same host', () => {
    expect(clientAddress('127.0.0.1', '1.2.3.4, 10.0.0.9')).toBe('10.0.0.9');
    expect(clientAddress('::1', ['10.0.0.9'])).toBe('10.0.0.9');
    expect(clientAddress('10.0.0.7', '1.2.3.4')).toBe('10.0.0.7');
    expect(clientAddress('127.0.0.1', 'nonsense')).toBe('127.0.0.1');
    expect(clientAddress('127.0.0.1', undefined)).toBe('127.0.0.1');
  });

  test('tells the wait in minutes', () => {
    expect(waitText(30 * 1000)).toBe('1 minute');
    expect(waitText(90 * 1000)).toBe('2 minutes');
  });
});
