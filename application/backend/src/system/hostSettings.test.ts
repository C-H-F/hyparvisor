import { describe, expect, test } from 'bun:test';
import { hostname, parseTimedatectl } from './hostSettings.js';

describe('hostSettings', () => {
  test('reads timedatectl show', () => {
    const output = [
      'Timezone=Europe/Vienna',
      'LocalRTC=no',
      'CanNTP=yes',
      'NTP=yes',
      'NTPSynchronized=no',
      'TimeUSec=Sun 2026-11-22 15:04:00 CET',
      '',
    ].join('\n');
    expect(parseTimedatectl(output, 5)).toEqual({
      now: 5,
      timezone: 'Europe/Vienna',
      ntp: true,
      synchronized: false,
      canNtp: true,
    });
    expect(parseTimedatectl('CanNTP=no\n', 0)).toMatchObject({
      timezone: 'UTC',
      ntp: false,
      canNtp: false,
    });
  });

  test('accepts host names like the script', () => {
    for (const x of ['hyparvisor', 'host-1', 'A', 'x'.repeat(63)])
      expect(hostname.safeParse(x).success).toBe(true);
    for (const x of ['', '-host', 'host-', 'my host', 'a.b', 'x'.repeat(64)])
      expect(hostname.safeParse(x).success).toBe(false);
  });
});
