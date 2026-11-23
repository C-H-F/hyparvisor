import { describe, expect, test } from 'bun:test';
import { cpuPercents, parseMeminfo, parseProcStat } from './hostMetrics.js';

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
});
