import { describe, expect, test } from 'bun:test';
import { switchTopology, type TopologyInput } from './switchPorts.js';

// `ovs-vsctl --format=json list …` of a host with br-enp0s3 (the physical
// card enp0s3) linked to br-sw1, as on the test system.
const bridges = (
  sw1Ids: [string, string][] = [],
  lanIds: [string, string][] = []
) => ({
  headings: ['_uuid', 'name', 'ports', 'external_ids'],
  data: [
    [
      ['uuid', 'b1'],
      'br-enp0s3',
      [
        'set',
        [
          ['uuid', 'p-lan-host'],
          ['uuid', 'p-pb'],
          ['uuid', 'p-enp'],
        ],
      ],
      ['map', lanIds],
    ],
    [
      ['uuid', 'b2'],
      'br-sw1',
      [
        'set',
        [
          ['uuid', 'p-sw1-host'],
          ['uuid', 'p-pa'],
          ['uuid', 'p-vnet'],
        ],
      ],
      ['map', sw1Ids],
    ],
  ],
});
const ports = {
  headings: ['_uuid', 'name', 'interfaces'],
  data: [
    [['uuid', 'p-pa'], 'pa-x', ['uuid', 'i-pa']],
    [['uuid', 'p-pb'], 'pb-x', ['uuid', 'i-pb']],
    [['uuid', 'p-sw1-host'], 'br-sw1', ['uuid', 'i-sw1']],
    [['uuid', 'p-enp'], 'enp0s3', ['uuid', 'i-enp']],
    [['uuid', 'p-lan-host'], 'br-enp0s3', ['uuid', 'i-lan']],
    [['uuid', 'p-vnet'], 'vnet0', ['uuid', 'i-vnet']],
  ],
};
const interfaces = {
  headings: ['_uuid', 'name', 'type', 'options', 'external_ids'],
  data: [
    [
      ['uuid', 'i-pb'],
      'pb-x',
      'patch',
      ['map', [['peer', 'pa-x']]],
      ['map', []],
    ],
    [
      ['uuid', 'i-pa'],
      'pa-x',
      'patch',
      ['map', [['peer', 'pb-x']]],
      ['map', []],
    ],
    [['uuid', 'i-sw1'], 'br-sw1', 'internal', ['map', []], ['map', []]],
    [['uuid', 'i-enp'], 'enp0s3', '', ['map', []], ['map', []]],
    [['uuid', 'i-lan'], 'br-enp0s3', 'internal', ['map', []], ['map', []]],
    [
      ['uuid', 'i-vnet'],
      'vnet0',
      '',
      ['map', []],
      ['map', [['attached-mac', '52:54:00:D0:2B:37']]],
    ],
  ],
};

const input = (overrides: Partial<TopologyInput> = {}): TopologyInput => ({
  bridges: bridges(),
  ports,
  interfaces,
  addresses: { 'br-enp0s3': ['10.0.2.15/24'], enp0s3: [], 'br-sw1': [] },
  hostUp: { 'br-enp0s3': true, 'br-sw1': false },
  physical: new Set(['enp0s3']),
  existing: new Set(['enp0s3', 'enp0s8', 'br-enp0s3', 'br-sw1', 'vnet0']),
  vmInterfaces: [
    {
      vm: 'New VM',
      mac: '52:54:00:d0:2b:37',
      bridge: 'br-sw1',
      enabled: true,
      running: true,
    },
    {
      vm: 'off-vm',
      mac: '52:54:00:00:00:01',
      bridge: 'br-sw1',
      enabled: false,
      running: false,
    },
  ],
  ...overrides,
});

const byName = (result: ReturnType<typeof switchTopology>, name: string) =>
  result.switches.find((x) => x.name === name)!;

describe('switchTopology', () => {
  test('lists the host, the card, links and VMs', () => {
    const result = switchTopology(input());
    const lan = byName(result, 'br-enp0s3');
    expect(
      lan.ports.map((x) => [x.kind, x.name, x.enabled, x.critical])
    ).toEqual([
      ['host', 'Host', true, true],
      ['switch', 'br-sw1', true, false],
      ['physical', 'enp0s3', true, true],
    ]);
    expect(lan.ports[0].addresses).toEqual(['10.0.2.15/24']);

    const sw1 = byName(result, 'br-sw1');
    expect(
      sw1.ports.map((x) => [x.kind, x.name, x.enabled, x.critical])
    ).toEqual([
      ['host', 'Host', false, false],
      ['switch', 'br-enp0s3', true, false],
      ['vm', 'New VM', true, false],
      ['vm', 'off-vm', false, false],
    ]);
    // The tap device of the running VM is not listed twice.
    expect(sw1.ports.some((x) => x.name === 'vnet0')).toBe(false);
    expect(result.stale).toEqual([]);
  });

  test('shows disabled links and cards and a removed host', () => {
    const result = switchTopology(
      input({
        bridges: bridges(
          [
            ['hyparvisor-host', 'removed'],
            ['hyparvisor-off-link-br-enp0s3', 'true'],
            ['hyparvisor-off-port-enp0s8', 'true'],
          ],
          []
        ),
      })
    );
    const sw1 = byName(result, 'br-sw1');
    expect(sw1.hostRemoved).toBe(true);
    expect(sw1.ports.some((x) => x.kind === 'host')).toBe(false);
    expect(
      sw1.ports.filter((x) => !x.enabled).map((x) => [x.kind, x.name])
    ).toEqual([
      ['switch', 'br-enp0s3'],
      ['physical', 'enp0s8'],
      ['vm', 'off-vm'],
    ]);
  });

  test('finds entries whose partner is gone', () => {
    const result = switchTopology(
      input({
        bridges: bridges([
          ['hyparvisor-off-link-br-gone', 'true'],
          ['hyparvisor-off-port-eth9', 'true'],
          // In a switch again, so no longer disabled.
          ['hyparvisor-off-port-enp0s3', 'true'],
          ['other-tool', 'x'],
        ]),
      })
    );
    expect(result.stale).toEqual([
      { bridge: 'br-sw1', key: 'hyparvisor-off-link-br-gone' },
      { bridge: 'br-sw1', key: 'hyparvisor-off-port-eth9' },
      { bridge: 'br-sw1', key: 'hyparvisor-off-port-enp0s3' },
    ]);
    expect(
      byName(result, 'br-sw1').ports.filter((x) => !x.enabled)
    ).toHaveLength(2);
  });
});
