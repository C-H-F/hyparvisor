import { describe, expect, test } from 'bun:test';
import {
  cpuPercents,
  isWholeDisk,
  parseDiskstats,
  parseMeminfo,
  parseNetDev,
  parseProcStat,
  rates,
} from './hostMetrics.js';

describe('hostMetrics', () => {
  test('reads busy and total time per CPU', () => {
    const before = parseProcStat(
      'cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 50 0 50 350 50 0 0 0 0 0\ncpu1 50 0 50 350 50 0 0 0 0 0\nintr 1 2\n'
    );
    const after = parseProcStat(
      'cpu  200 0 150 800 150 0 0 0 0 0\ncpu0 140 0 90 360 60 0 0 0 0 0\ncpu1 60 0 60 440 90 0 0 0 0 0\n'
    );
    expect(before).toHaveLength(3);
    // cpu: busy 150 of 300, cpu0: 130 of 150, cpu1: 20 of 150.
    expect(cpuPercents(before, after)).toEqual([50, 86.7, 13.3]);
  });

  test('reads memory in use without cache', () => {
    const mem = parseMeminfo(
      'MemTotal:       16000000 kB\nMemFree:         2000000 kB\nMemAvailable:    6000000 kB\nBuffers:          100000 kB\nCached:          3000000 kB\nSReclaimable:     400000 kB\n'
    );
    expect(mem).toEqual({
      total: 16000000 * 1024,
      used: 10000000 * 1024,
      cache: 3500000 * 1024,
    });
  });

  test('reads network counters', () => {
    const text = [
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
      '    lo: 1000 10 0 0 0 0 0 0 1000 10 0 0 0 0 0 0',
      'enp0s3: 5000000 4000 0 0 0 0 0 0 300000 2000 0 0 0 0 0 0',
    ].join('\n');
    expect(parseNetDev(text).get('enp0s3')).toEqual([5000000, 300000]);
  });

  test('reads whole disks of diskstats', () => {
    const text = [
      '   8       0 sda 100 0 2000 50 40 0 800 30 0 120 80 0 0 0 0',
      '   8       1 sda1 90 0 1900 45 40 0 800 30 0 110 75 0 0 0 0',
      '   7       0 loop0 5 0 10 1 0 0 0 0 0 1 1 0 0 0 0',
      ' 259       0 nvme0n1 10 0 300 5 4 0 80 3 0 12 8 0 0 0 0',
    ].join('\n');
    const disks = parseDiskstats(text);
    expect([...disks.keys()]).toEqual(['sda', 'nvme0n1']);
    expect(disks.get('sda')).toEqual([2000, 800, 120]);
    expect(isWholeDisk('nvme0n1p2')).toBe(false);
  });

  test('turns counters into rates', () => {
    const before = new Map([['sda', [1000, 0, 100]]]);
    const after = new Map([
      ['sda', [3000, 400, 600]],
      ['sdb', [5, 5, 5]],
    ]);
    expect([...rates(before, after, 2)]).toEqual([['sda', [1000, 200, 250]]]);
  });
});
