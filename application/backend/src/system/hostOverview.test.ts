import { describe, expect, test } from 'bun:test';
import {
  lastSystemUpgrade,
  packageVersion,
  parseOsRelease,
  snapshotIds,
} from './hostOverview.js';

describe('hostOverview', () => {
  test('finds the last full system upgrade in pacman.log', () => {
    const log = [
      '[2026-11-10T09:00:00+0100] [PACMAN] starting full system upgrade',
      '[2026-11-10T09:01:00+0100] [ALPM] upgraded linux (6.17.6-1 -> 6.17.7-1)',
      "[2026-11-18T10:00:00+0100] [PACMAN] Running 'pacman -S curl'",
      '[2026-11-18T10:30:00+0100] [PACMAN] starting full system upgrade',
      '[2026-11-18T10:31:00+0100] [ALPM] transaction completed',
      '',
    ].join('\n');
    expect(lastSystemUpgrade(log)).toBe(
      Date.parse('2026-11-18T10:30:00+01:00')
    );
    expect(lastSystemUpgrade('')).toBe(null);
  });

  test('lists snapshot ids newest first', () => {
    expect(
      snapshotIds(['20261104-120000', 'lost+found', '20261120-083000'])
    ).toEqual(['20261120-083000', '20261104-120000']);
  });

  test('reads the version of pacman -Q', () => {
    expect(packageVersion('hyparvisor 0.1.r42.g1234567-1\n')).toBe(
      '0.1.r42.g1234567-1'
    );
    expect(packageVersion('')).toBe(null);
  });

  test('reads /etc/os-release', () => {
    expect(
      parseOsRelease(
        'NAME="Arch Linux"\nPRETTY_NAME="Arch Linux"\nID=arch\nANSI_COLOR="38;2;23;147;209"\n'
      )
    ).toEqual({ id: 'arch', name: 'Arch Linux' });
    expect(parseOsRelease('')).toEqual({ id: 'linux', name: 'Linux' });
  });
});
