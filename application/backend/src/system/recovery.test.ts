import { describe, expect, test } from 'bun:test';
import { parsePacmanLog, snapshotTime } from './recovery.js';

const log = `[2026-11-18T09:59:58+0100] [ALPM] upgraded bash (5.2.037-1 -> 5.2.037-2)
[2026-11-18T10:00:00+0100] [PACMAN] Running 'pacman -Syu --noconfirm'
[2026-11-18T10:00:05+0100] [ALPM] transaction started
[2026-11-18T10:00:06+0100] [ALPM] upgraded linux-lts (6.12.1-1 -> 6.12.2-1)
[2026-11-18T10:00:07+0100] [ALPM] installed libosinfo (1.11.0-2)
[2026-11-18T10:00:08+0100] [ALPM] removed old-tool (1.0-1)
[2026-11-18T10:00:09+0100] [ALPM-SCRIPTLET] ==> Building image from preset
[2026-11-18 10:01] [ALPM] downgraded zstd (1.5.7-2 -> 1.5.7-1)`;

describe('pacman.log', () => {
  test('lists the changes since the snapshot', () => {
    const since = Date.parse('2026-11-18T10:00:00+01:00');
    expect(parsePacmanLog(log, since)).toEqual([
      {
        action: 'upgraded',
        name: 'linux-lts',
        version: '6.12.1-1 -> 6.12.2-1',
        time: Date.parse('2026-11-18T10:00:06+01:00'),
      },
      {
        action: 'installed',
        name: 'libosinfo',
        version: '1.11.0-2',
        time: Date.parse('2026-11-18T10:00:07+01:00'),
      },
      {
        action: 'removed',
        name: 'old-tool',
        version: '1.0-1',
        time: Date.parse('2026-11-18T10:00:08+01:00'),
      },
      {
        action: 'downgraded',
        name: 'zstd',
        version: '1.5.7-2 -> 1.5.7-1',
        time: new Date(2026, 10, 18, 10, 1).getTime(),
      },
    ]);
  });

  test('ignores other lines and older changes', () => {
    expect(parsePacmanLog(log, Date.parse('2026-11-19T00:00:00Z'))).toEqual(
      []
    );
  });
});

test('snapshot ids are local times', () => {
  expect(snapshotTime('20261118-095900')).toBe(
    new Date(2026, 10, 18, 9, 59, 0).getTime()
  );
  expect(snapshotTime('broken')).toBeNull();
});
