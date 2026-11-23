import { describe, expect, test } from 'bun:test';
import { parseDomstats, vmSampleOf } from './vmMetrics.js';

const reading = (cpu: number, rd: number, rx: number) =>
  `Domain: 'win11-work'
  state.state=1
  cpu.time=${cpu}
  balloon.current=4194304
  balloon.rss=2097152
  vcpu.current=4
  net.count=1
  net.0.name=vnet0
  net.0.rx.bytes=${rx}
  net.0.tx.bytes=1000
  block.count=2
  block.0.name=vda
  block.0.rd.bytes=${rd}
  block.0.wr.bytes=0
  block.1.name=sda
  block.1.rd.bytes=${rd}
  block.1.wr.bytes=0

Domain: 'pihole'
  state.state=1
  cpu.time=5
`;

describe('vmMetrics', () => {
  test('reads domstats', () => {
    const stats = parseDomstats(reading(1e9, 0, 0));
    expect([...stats.keys()]).toEqual(['win11-work', 'pihole']);
    expect(stats.get('win11-work')!.get('balloon.rss')).toBe(2097152);
    expect(stats.get('win11-work')!.has('net.0.name')).toBe(false);
  });

  test('turns two readings into a sample', () => {
    const before = parseDomstats(reading(1e9, 0, 0)).get('win11-work')!;
    const after = parseDomstats(reading(1e9 + 8e9, 10e6, 5e6)).get(
      'win11-work'
    )!;
    // 8 s of CPU time in 5 s on 4 vCPUs: 40 %.
    expect(vmSampleOf(before, after, 5, 7)).toEqual({
      time: 7,
      cpu: 40,
      memory: 2097152 * 1024,
      diskRead: 4e6,
      diskWrite: 0,
      netRx: 1e6,
      netTx: 0,
    });
  });
});
