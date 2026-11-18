import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  networkDefinition,
  readNetworkDefinition,
  writeNetworkDefinition,
} from './network.js';
import { buildXml, parseXml } from '../xml/xml.js';

const fixtures = join(import.meta.dir, 'fixtures', 'network');
const fixture = (name: string) => readFileSync(join(fixtures, name), 'utf8');
// The XML as the builder writes it, to compare independent of formatting.
const normalize = (xml: string) => buildXml('network', parseXml(xml, 'network'));

describe('round trip', () => {
  for (const name of readdirSync(fixtures)) {
    test(`${name} stays unchanged`, () => {
      const xml = fixture(name);
      // Like the frontend: read, send as JSON, validate and write back.
      const sent = JSON.parse(JSON.stringify(readNetworkDefinition(xml)));
      const written = writeNetworkDefinition(networkDefinition.parse(sent), xml);
      expect(written).toBe(normalize(xml));
    });
  }
});

describe('reading', () => {
  test('reads a NAT network', () => {
    expect(readNetworkDefinition(fixture('default-nat.xml'))).toEqual({
      name: 'default',
      uuid: '9a05da11-e96b-47f3-8253-a3a482e445f5',
      title: '',
      description: '',
      ipv6: false,
      bridge: { name: 'virbr0' },
      forward: { mode: 'nat', interfaces: [] },
      openvswitch: false,
    });
  });

  test('reads interfaces and Open vSwitch', () => {
    expect(readNetworkDefinition(fixture('macvtap.xml')).forward).toEqual({
      mode: 'bridge',
      interfaces: ['eth20', 'eth21'],
    });
    expect(readNetworkDefinition(fixture('ovs-bridge.xml')).openvswitch).toBe(
      true
    );
  });

  test('reads an isolated network', () => {
    const definition = readNetworkDefinition(fixture('isolated.xml'));
    expect(definition.forward).toEqual({ interfaces: [] });
    expect(definition.ipv6).toBe(true);
  });
});

describe('writing', () => {
  test('changing the mode keeps NAT details out of other modes', () => {
    const xml = fixture('macvtap.xml');
    const definition = readNetworkDefinition(xml);
    definition.forward = { mode: 'nat', interfaces: [] };
    const node = parseXml(writeNetworkDefinition(definition, xml), 'network');
    expect(node.forward).toEqual({ '@mode': 'nat' });
    expect(node.title).toBe('Direct');
  });

  test('leaving NAT mode removes the NAT settings', () => {
    const xml = fixture('default-nat.xml');
    const definition = readNetworkDefinition(xml);
    definition.forward = { mode: 'route', dev: 'eth0', interfaces: [] };
    const node = parseXml(writeNetworkDefinition(definition, xml), 'network');
    expect(node.forward).toEqual({ '@mode': 'route', '@dev': 'eth0' });
  });

  test('removing Open vSwitch and the title', () => {
    const xml = fixture('ovs-bridge.xml');
    const definition = readNetworkDefinition(xml);
    definition.openvswitch = false;
    definition.description = '';
    const node = parseXml(writeNetworkDefinition(definition, xml), 'network');
    expect(node.virtualport).toBeUndefined();
    expect(node.description).toBeUndefined();
    expect(node.bridge).toEqual({ '@name': 'vswitch0' });
  });

  test('keeps IP, DNS and metadata when editing', () => {
    const xml = fixture('isolated.xml');
    const definition = readNetworkDefinition(xml);
    definition.name = 'renamed';
    definition.bridge.name = 'virbr9';
    const node = parseXml(writeNetworkDefinition(definition, xml), 'network');
    expect(node.name).toBe('renamed');
    expect(node.bridge).toEqual({
      '@name': 'virbr9',
      '@stp': 'on',
      '@delay': '0',
    });
    expect(node.dns).toBeDefined();
    expect(node.ip).toBeDefined();
    expect(node.metadata).toBeDefined();
    expect(node['@trustGuestRxFilters']).toBe('no');
  });

  test('creates a new network from partial input', () => {
    const definition = networkDefinition.parse({
      name: 'vswitch1',
      bridge: { name: 'vswitch1' },
      forward: { mode: 'bridge' },
      openvswitch: true,
    });
    expect(parseXml(writeNetworkDefinition(definition), 'network')).toEqual({
      name: 'vswitch1',
      bridge: { '@name': 'vswitch1' },
      forward: { '@mode': 'bridge' },
      virtualport: { '@type': 'openvswitch' },
    });
  });
});
