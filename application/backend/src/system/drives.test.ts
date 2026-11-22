import { describe, expect, test } from 'bun:test';
import { drivesFrom, folderName, parseDrivesConfig } from './drives.js';

const part = (path: string, extra: object) => ({
  path,
  size: 1e9,
  type: 'part',
  fstype: null,
  label: null,
  uuid: null,
  mountpoints: [],
  model: null,
  serial: null,
  tran: null,
  rm: false,
  ...extra,
});
const disk = (path: string, model: string, children: object[]) => ({
  ...part(path, {}),
  type: 'disk',
  size: 1e12,
  model,
  serial: 'S1',
  tran: 'sata',
  children,
});

// Like lsblk on a host: system disk, a mounted data disk, a disk passed
// through to a VM, a CD drive and an empty zram device.
const devices = [
  disk('/dev/sda', 'SYSTEM SSD', [
    part('/dev/sda1', {
      fstype: 'vfat',
      uuid: 'D749-3DF8',
      mountpoints: ['/boot'],
    }),
    part('/dev/sda2', {
      fstype: 'btrfs',
      uuid: 'aaaa',
      mountpoints: ['/home', '/'],
    }),
  ]),
  disk('/dev/sdb', 'DATA HDD', [
    part('/dev/sdb1', {
      fstype: 'ext4',
      label: 'Backups',
      uuid: 'bbbb-1111',
      mountpoints: ['/var/lib/hyparvisor/storage/drives/Backups'],
    }),
    part('/dev/sdb2', { fstype: 'swap', uuid: 'swap-1' }),
  ]),
  disk('/dev/sdc', 'VM DISK', []),
  { ...part('/dev/sr0', { fstype: 'iso9660' }), type: 'rom' },
  {
    ...part('/dev/zram0', { mountpoints: ['[SWAP]'] }),
    type: 'disk',
    size: 1e9,
  },
];

describe('drives', () => {
  const drives = drivesFrom(
    devices as any,
    parseDrivesConfig('bbbb-1111 Backups\n'),
    new Map([['/dev/sdc', '/dev/disk/by-id/ata-VM_DISK_S1']]),
    new Map([['/dev/sdc', ['win11']]]),
    '/'
  );

  test('finds the drive with the storage', () => {
    expect(drives.filter((x) => x.holdsStorage).map((x) => x.path)).toEqual([
      '/dev/sda',
    ]);
  });

  test('lists disks only, without zram', () => {
    expect(drives.map((x) => x.path)).toEqual([
      '/dev/sda',
      '/dev/sdb',
      '/dev/sdc',
    ]);
  });

  test('keeps out of the system disk', () => {
    expect(drives[0].system).toBe(true);
    expect(drives[1].system).toBe(false);
  });

  test('knows what Hyparvisor mounted', () => {
    expect(drives[1].volumes).toEqual([
      {
        path: '/dev/sdb1',
        size: 1e9,
        fileSystem: 'ext4',
        label: 'Backups',
        uuid: 'bbbb-1111',
        mountedAt: '/var/lib/hyparvisor/storage/drives/Backups',
        space: null,
      },
    ]);
  });

  test('knows which VM uses a disk', () => {
    expect(drives[2]).toMatchObject({
      byId: '/dev/disk/by-id/ata-VM_DISK_S1',
      usedBy: ['win11'],
      volumes: [],
    });
  });
});

test('refuses a flat list of partitions', () => {
  const flat = [
    disk('/dev/sda', 'SYSTEM', []),
    ...(devices[0] as any).children,
  ];
  expect(() =>
    drivesFrom(flat as any, new Map(), new Map(), new Map())
  ).toThrow();
});

describe('folder names', () => {
  const volume = {
    path: '',
    size: 0,
    fileSystem: 'ext4',
    mountedAt: null,
    space: null,
  };
  test('come from the label', () => {
    expect(
      folderName({ ...volume, label: 'My Disk', uuid: 'abc' }, new Set())
    ).toBe('My-Disk');
  });
  test('fall back to the UUID and stay unique', () => {
    expect(
      folderName(
        { ...volume, label: null, uuid: '1ee5b7a0-ce60' },
        new Set(['drive-1ee5b7a0'])
      )
    ).toBe('drive-1ee5b7a0-2');
  });
});
