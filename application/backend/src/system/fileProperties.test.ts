import { describe, expect, test } from 'bun:test';
import { modeString, namesById, parseImageInfo } from './fileProperties.js';

describe('fileProperties', () => {
  test('writes the permission bits like ls', () => {
    expect(modeString(0o100644)).toBe('rw-r--r--');
    expect(modeString(0o40755)).toBe('rwxr-xr-x');
    expect(modeString(0o4755)).toBe('rwsr-xr-x');
    expect(modeString(0o1777)).toBe('rwxrwxrwt');
    expect(modeString(0o2640)).toBe('rw-r-S---');
  });

  test('reads names from /etc/passwd', () => {
    const names = namesById(
      'root:x:0:0::/root:/bin/bash\nhyparvisor:x:968:968::/var/lib/hyparvisor:/usr/bin/nologin\n'
    );
    expect(names.get(0)).toBe('root');
    expect(names.get(968)).toBe('hyparvisor');
  });

  test('reads qemu-img info', () => {
    expect(
      parseImageInfo(
        JSON.stringify({
          'virtual-size': 21474836480,
          filename: 'vm.qcow2',
          format: 'qcow2',
          'actual-size': 1234567,
          'backing-filename': 'base.qcow2',
          'full-backing-filename':
            '/var/lib/hyparvisor/storage/disks/base.qcow2',
        })
      )
    ).toEqual({
      format: 'qcow2',
      virtualSize: 21474836480,
      actualSize: 1234567,
      backingFile: '/var/lib/hyparvisor/storage/disks/base.qcow2',
    });
    expect(parseImageInfo('{}')).toBe(null);
  });
});
