import { describe, expect, test } from 'bun:test';
import {
  parseMountinfo,
  storageInfoFrom,
  storageMountPoint,
} from './storage.js';

const root =
  '29 1 0:26 /@ / rw,relatime shared:1 - btrfs /dev/sda2 rw,compress=zstd:3,subvol=/@';
const storage =
  '61 29 0:26 /@hyparvisor-storage /var/lib/hyparvisor/storage rw,relatime shared:31 - btrfs /dev/sda2 rw,subvol=/@hyparvisor-storage';

describe('storage', () => {
  test('finds the mount point the storage is on', () => {
    expect(storageMountPoint(parseMountinfo(`${root}\n${storage}\n`))).toBe(
      '/var/lib/hyparvisor/storage'
    );
    expect(storageMountPoint(parseMountinfo(root))).toBe('/');
    expect(storageMountPoint(new Map())).toBe(null);
  });

  test('an own subvolume is not part of the snapshots', () => {
    expect(storageInfoFrom(parseMountinfo(`${root}\n${storage}\n`))).toEqual({
      path: '/var/lib/hyparvisor/storage',
      space: null,
      subvolume: '@hyparvisor-storage',
      fileSystem: 'btrfs',
      inSnapshots: false,
    });
  });

  test('a plain folder on btrfs is part of the snapshots', () => {
    expect(storageInfoFrom(parseMountinfo(root))).toMatchObject({
      subvolume: null,
      inSnapshots: true,
    });
  });

  test('a plain folder on ext4 is not', () => {
    const ext4 = '25 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw';
    expect(storageInfoFrom(parseMountinfo(ext4))).toEqual({
      path: '/var/lib/hyparvisor/storage',
      space: null,
      subvolume: null,
      fileSystem: 'ext4',
      inSnapshots: false,
    });
  });

  test('unescapes mount points', () => {
    const line = '70 29 0:40 / /mnt/my\\040disk rw - ext4 /dev/sdb1 rw';
    expect(parseMountinfo(line).get('/mnt/my disk')?.fileSystem).toBe('ext4');
  });
});
