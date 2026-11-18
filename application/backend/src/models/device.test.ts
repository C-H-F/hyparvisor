import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { type Device, device, devicesCodec } from './device.js';
import { asNode, toArray } from '../xml/codec.js';
import { buildXml, parseXml, type XmlNode } from '../xml/xml.js';

const fixture = (name: string) =>
  readFileSync(join(import.meta.dir, 'fixtures', 'domain', name), 'utf8');
const devicesOf = (name: string) =>
  asNode(parseXml(fixture(name), 'domain').devices);
// Like the frontend: send as JSON and validate.
const send = (devices: Device[]) =>
  device.array().parse(JSON.parse(JSON.stringify(devices)));
const build = (node: XmlNode) => buildXml('devices', node);

function removeAliases(node: XmlNode) {
  for (const kind of ['disk', 'interface', 'input'])
    for (const element of toArray(node[kind])) delete asNode(element).alias;
  return node;
}

describe('reading', () => {
  test('reads the devices Hyparvisor manages', () => {
    const devices = devicesCodec.read(devicesOf('archlinux.xml'));
    expect(devices.map((x) => `${x.deviceType} ${x.key}`)).toEqual([
      'disk disk#0',
      'disk disk#1',
      'disk disk#2',
      'interface interface#0',
      'interface interface#1',
      'graphics graphics#0',
      'input input#0',
      'input input#1',
      'input input#2',
    ]);
    expect(devices[0]).toEqual({
      deviceType: 'disk',
      key: 'disk#0',
      type: 'file',
      device: 'disk',
      source: { type: 'file', value: '/var/lib/libvirt/images/archlinux.qcow2' },
      driver: { name: 'qemu', type: 'qcow2', discard: 'unmap' },
      target: { dev: 'vda', bus: 'virtio' },
      readonly: false,
    });
    expect(devices[2]).toMatchObject({ device: 'cdrom', readonly: true });
    expect(devices[2]).not.toHaveProperty('source');
    expect(devices[4]).toEqual({
      deviceType: 'interface',
      key: 'interface#1',
      interfaceType: 'bridge',
      macAddress: '52:54:00:12:34:56',
      sourceBridge: 'vswitch0',
      model: 'e1000e',
    });
    expect(devices[5]).toEqual({
      deviceType: 'graphics',
      key: 'graphics#0',
      graphicsDevice: 'vnc',
      port: -1,
      autoport: true,
      listenType: 'address',
      listenAddress: '0.0.0.0',
    });
  });

  test('uses aliases as keys', () => {
    const devices = devicesCodec.read(devicesOf('archlinux-aliases.xml'));
    expect(devices.map((x) => x.key)).toEqual([
      'ua-hyp-disk0000001',
      'ua-hyp-disk0000002',
      'ua-hyp-cdrom000001',
      'ua-hyp-net00000001',
      'ua-hyp-net00000002',
      'graphics#0',
      'ua-hyp-tablet00001',
      'ua-hyp-mouse000001',
      'ua-hyp-keyboard001',
    ]);
  });
});

describe('writing', () => {
  test('devices with aliases stay unchanged', () => {
    const node = devicesOf('archlinux-aliases.xml');
    const original = build(structuredClone(node));
    devicesCodec.write(node, send(devicesCodec.read(node)));
    expect(build(node)).toBe(original);
  });

  test('devices without alias only get one', () => {
    const node = devicesOf('archlinux.xml');
    const original = build(structuredClone(node));
    devicesCodec.write(node, send(devicesCodec.read(node)));
    for (const kind of ['disk', 'interface', 'input'])
      for (const element of toArray(node[kind]))
        expect(asNode(asNode(element).alias)['@name']).toStartWith('ua-hyp-');
    expect(toArray(node.graphics)[0]).not.toHaveProperty('alias');
    expect(build(removeAliases(node))).toBe(original);
  });

  test('removing a device keeps the settings of the others', () => {
    const node = devicesOf('archlinux.xml');
    const devices = devicesCodec.read(node).filter((x) => x.key !== 'disk#0');
    devicesCodec.write(node, devices);
    const disks = toArray(node.disk).map(asNode);
    expect(disks).toHaveLength(2);
    expect(disks[0].serial).toBe('DATA0001');
    expect(disks[0].iotune).toBeUndefined();
  });

  test('reordering keeps every setting with its device', () => {
    const node = devicesOf('archlinux-aliases.xml');
    const devices = devicesCodec.read(node);
    devicesCodec.write(node, [devices[1], devices[0], ...devices.slice(2)]);
    const disks = toArray(node.disk).map(asNode);
    expect(asNode(disks[0].target)['@dev']).toBe('vdb');
    expect(disks[0].serial).toBe('DATA0001');
    expect(asNode(disks[1].target)['@dev']).toBe('vda');
    expect(disks[1].iotune).toBeDefined();
  });

  test('keeps devices Hyparvisor does not manage', () => {
    const node = devicesOf('archlinux.xml');
    devicesCodec.write(node, []);
    expect(Object.keys(node).sort()).toEqual([
      'channel',
      'console',
      'controller',
      'emulator',
      'memballoon',
      'serial',
      'video',
    ]);
  });

  test('a new device starts empty and gets an alias', () => {
    const node = devicesOf('archlinux.xml');
    const devices = devicesCodec.read(node);
    devices.push(
      ...send([
        {
          deviceType: 'disk',
          type: 'file',
          device: 'cdrom',
          source: { type: 'file', value: '/iso/arch.iso' },
          target: { dev: 'sdb', bus: 'sata' },
          readonly: true,
        } as Device,
      ])
    );
    devicesCodec.write(node, devices);
    const added = asNode(toArray(node.disk)[3]);
    expect(added).toMatchObject({
      '@type': 'file',
      '@device': 'cdrom',
      source: { '@file': '/iso/arch.iso' },
      target: { '@dev': 'sdb', '@bus': 'sata' },
      readonly: '',
    });
    expect(asNode(added.alias)['@name']).toStartWith('ua-hyp-');
  });

  test('a key used twice gives a new device', () => {
    const node = devicesOf('archlinux-aliases.xml');
    const devices = devicesCodec.read(node);
    devicesCodec.write(node, [...devices, { ...devices[0] }]);
    const disks = toArray(node.disk).map(asNode);
    expect(disks).toHaveLength(4);
    expect(disks[3].iotune).toBeUndefined();
    expect(asNode(disks[3].alias)['@name']).not.toBe('ua-hyp-disk0000001');
  });

  test('switching the network adapter to a bridge', () => {
    const node = devicesOf('archlinux-aliases.xml');
    const devices = devicesCodec.read(node);
    const adapter = devices[3] as Extract<Device, { deviceType: 'interface' }>;
    adapter.interfaceType = 'bridge';
    adapter.sourceNetwork = undefined;
    adapter.sourceBridge = 'vswitch1';
    devicesCodec.write(node, devices);
    expect(asNode(toArray(node.interface)[0]).source).toEqual({
      '@bridge': 'vswitch1',
    });
  });

  test('changing the VNC address changes the listen attribute too', () => {
    const node = devicesOf('archlinux.xml');
    const devices = devicesCodec.read(node);
    const vnc = devices[5] as Extract<Device, { deviceType: 'graphics' }>;
    vnc.listenAddress = '127.0.0.1';
    devicesCodec.write(node, devices);
    expect(asNode(node.graphics)).toMatchObject({
      '@listen': '127.0.0.1',
      '@passwd': 'secret',
      listen: { '@type': 'address', '@address': '127.0.0.1' },
    });
  });
});
