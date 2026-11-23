import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { readVmDefinition, vmDefinition, writeVmDefinition } from './vm.js';
import { asNode, toArray } from '../xml/codec.js';
import { buildXml, parseXml } from '../xml/xml.js';

const fixture = (name: string) =>
  readFileSync(join(import.meta.dir, 'fixtures', 'domain', name), 'utf8');
const normalize = (xml: string) => buildXml('domain', parseXml(xml, 'domain'));
// Like the frontend: read, send as JSON and validate.
const roundTrip = (xml: string) =>
  vmDefinition.parse(JSON.parse(JSON.stringify(readVmDefinition(xml))));

describe('round trip', () => {
  test('a VM saved by Hyparvisor stays unchanged', () => {
    const xml = fixture('archlinux-aliases.xml');
    expect(writeVmDefinition(roundTrip(xml), xml)).toBe(normalize(xml));
  });

  test('another VM only gets aliases and the Hyparvisor metadata', () => {
    const xml = fixture('archlinux.xml');
    const node = parseXml(writeVmDefinition(roundTrip(xml), xml), 'domain');
    const devices = asNode(node.devices);
    for (const kind of ['disk', 'interface', 'input'])
      for (const element of toArray(devices[kind]))
        delete asNode(element).alias;
    delete asNode(node.metadata)['hyparvisor:management'];
    expect(buildXml('domain', node)).toBe(normalize(xml));
  });
});

describe('reading', () => {
  test('reads the VM', () => {
    const { devices, ...definition } = readVmDefinition(
      fixture('archlinux-aliases.xml')
    );
    expect(definition).toEqual({
      name: 'archlinux',
      uuid: '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7',
      title: 'Arch Linux',
      description: '',
      hypervisor: 'kvm',
      memory: 4 * 1024 ** 3,
      vcpuCount: 4,
      osId: 'http://archlinux.org/archlinux/rolling',
      osType: 'hvm',
      osArch: 'x86_64',
      bootDevices: ['hd', 'cdrom'],
      acpi: true,
      apic: true,
      hyparvisorVersion: '0.1',
    });
    expect(devices).toHaveLength(9);
  });

  test('reads memory in other units', () => {
    const xml = '<domain><memory unit="GiB">2</memory></domain>';
    expect(readVmDefinition(xml).memory).toBe(2 * 1024 ** 3);
  });

  test('requires memory', () => {
    expect(() => vmDefinition.parse({ name: 'vm' })).toThrow();
  });

  test('reads a VM named like a number', () => {
    expect(readVmDefinition('<domain><name>2024</name></domain>').name).toBe(
      '2024'
    );
  });
});

describe('writing', () => {
  test('keeps CPU, clock, controllers and other unknown parts', () => {
    const xml = fixture('archlinux.xml');
    const definition = roundTrip(xml);
    definition.vcpuCount = 8;
    definition.memory = 8 * 1024 ** 3;
    definition.bootDevices = ['cdrom'];
    definition.apic = false;
    const node = parseXml(writeVmDefinition(definition, xml), 'domain');
    expect(node.vcpu).toEqual({ '#text': '8', '@placement': 'static' });
    expect(node.memory).toEqual({ '#text': '8388608', '@unit': 'KiB' });
    expect(node.currentMemory).toEqual({ '#text': '8388608', '@unit': 'KiB' });
    expect(toArray(asNode(node.os).boot)).toEqual([{ '@dev': 'cdrom' }]);
    expect(asNode(asNode(node.os).type)['@machine']).toBe('pc-q35-9.1');
    expect(node.features).toEqual({ acpi: '', vmport: { '@state': 'off' } });
    for (const tag of ['cpu', 'clock', 'pm', 'on_crash'])
      expect(node[tag]).toEqual(parseXml(xml, 'domain')[tag]);
    expect(asNode(node.devices).controller).toHaveLength(3);
  });

  test('reducing the vCPUs to 1 writes 1', () => {
    const xml = fixture('archlinux.xml');
    const definition = roundTrip(xml);
    definition.vcpuCount = 1;
    const node = parseXml(writeVmDefinition(definition, xml), 'domain');
    expect(node.vcpu).toEqual({ '#text': '1', '@placement': 'static' });
  });

  test('changing the OS keeps the namespace', () => {
    const xml = fixture('archlinux.xml');
    const definition = roundTrip(xml);
    definition.osId = 'http://microsoft.com/win/11';
    const node = parseXml(writeVmDefinition(definition, xml), 'domain');
    expect(asNode(node.metadata)['libosinfo:libosinfo']).toEqual({
      '@xmlns:libosinfo': 'http://libosinfo.org/xmlns/libvirt/domain/1.0',
      'libosinfo:os': { '@id': 'http://microsoft.com/win/11' },
    });
  });

  test('creates a new VM with what libvirt requires', () => {
    const definition = vmDefinition.parse({
      name: 'New VM',
      memory: 1024 ** 3,
      osId: 'unknown',
      acpi: true,
      devices: [
        { deviceType: 'input', inputDevice: 'tablet', bus: 'usb' },
        {
          deviceType: 'graphics',
          graphicsDevice: 'vnc',
          port: -1,
          autoport: true,
          listenType: 'address',
          listenAddress: '0.0.0.0',
        },
      ],
    });
    const node = parseXml(writeVmDefinition(definition), 'domain');
    expect(node.name).toBe('New VM');
    expect(node.title).toBeUndefined();
    expect(node.uuid).toBeUndefined();
    expect(node['@type']).toBe('kvm');
    expect(node.memory).toEqual({ '#text': '1048576', '@unit': 'KiB' });
    expect(node.os).toEqual({ type: { '#text': 'hvm', '@arch': 'x86_64' } });
    expect(node.features).toEqual({ acpi: '' });
    expect(asNode(node.metadata)['hyparvisor:management']).toEqual({
      '@xmlns:hyparvisor': 'https://hyparvisor.com/schema/v1',
      version: '0.1',
    });
    expect(asNode(asNode(node.devices).input)['@type']).toBe('tablet');
    expect(asNode(asNode(node.devices).graphics)['@listen']).toBeUndefined();
  });

  test('other values than the defaults of a new VM', () => {
    const definition = vmDefinition.parse({
      name: 'i686',
      memory: 512 * 1024 ** 2,
      hypervisor: 'qemu',
      osArch: 'i686',
    });
    const node = parseXml(writeVmDefinition(definition), 'domain');
    expect(node['@type']).toBe('qemu');
    expect(node.os).toEqual({ type: { '#text': 'hvm', '@arch': 'i686' } });
  });

  test('keeps the pin of the dashboard in the metadata of Hyparvisor', () => {
    const xml = fixture('archlinux.xml');
    const pinned = writeVmDefinition(
      { ...readVmDefinition(xml), pin: 'important' },
      xml
    );
    expect(
      asNode(parseXml(pinned, 'domain').metadata)['hyparvisor:management']
    ).toMatchObject({
      '@xmlns:hyparvisor': 'https://hyparvisor.com/schema/v1',
      pin: 'important',
      version: '0.1',
    });
    expect(readVmDefinition(pinned).pin).toBe('important');
    const unpinned = writeVmDefinition(
      { ...readVmDefinition(pinned), pin: undefined },
      pinned
    );
    expect(readVmDefinition(unpinned).pin).toBeUndefined();
    expect(readVmDefinition(unpinned).hyparvisorVersion).toBe('0.1');
  });
});
