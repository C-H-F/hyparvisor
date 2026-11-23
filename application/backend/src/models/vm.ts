import { z } from 'zod';
import {
  asNode,
  attr,
  child,
  childText,
  type Codec,
  flag,
  type Infer,
  type InferInput,
  int,
  list,
  object,
  oneOf,
  readOnly,
  str,
  text,
  withDefault,
} from '../xml/codec.js';
import { buildXml, parseXml, type XmlNode } from '../xml/xml.js';
import { devicesCodec } from './device.js';

// A VM, limited to what Hyparvisor can configure. Everything else in the
// domain XML, like the CPU model, clock or controllers, is kept when saving.
// https://libvirt.org/formatdomain.html

export const bootDevices = ['fd', 'hd', 'cdrom', 'network'] as const;
export type BootDevice = (typeof bootDevices)[number];

//#region memory
// Units of libvirt in bytes.
const memoryUnits: Record<string, number> = {
  b: 1,
  bytes: 1,
  KB: 1e3,
  k: 1024,
  KiB: 1024,
  MB: 1e6,
  M: 1024 ** 2,
  MiB: 1024 ** 2,
  GB: 1e9,
  G: 1024 ** 3,
  GiB: 1024 ** 3,
  TB: 1e12,
  T: 1024 ** 4,
  TiB: 1024 ** 4,
};

function readBytes(node: XmlNode, tag: string) {
  const element = asNode(node[tag]);
  const amount = int.parse(String(element['#text'] ?? ''));
  const unit = memoryUnits[String(element['@unit'] ?? 'KiB')];
  return amount === undefined || unit === undefined ? undefined : amount * unit;
}

function writeKiB(node: XmlNode, tag: string, bytes: number) {
  node[tag] = {
    ...asNode(node[tag]),
    '#text': String(Math.ceil(bytes / 1024)),
    '@unit': 'KiB',
  };
}

// The memory in bytes, which libvirt requires. Hyparvisor does not use
// ballooning, so the current memory is the same.
const memory: Codec<number> = {
  schema: z.number().int().positive(),
  read: (node) => readBytes(node, 'memory') ?? 0,
  write(node, value) {
    if (value === undefined || value === readBytes(node, 'memory')) return;
    writeKiB(node, 'memory', value);
    writeKiB(node, 'currentMemory', value);
  },
};
//#endregion memory

//#region metadata
const LIBOSINFO = 'libosinfo:libosinfo';
const LIBOSINFO_NAMESPACE = 'http://libosinfo.org/xmlns/libvirt/domain/1.0';
const osIdPath = child(`${LIBOSINFO}/libosinfo:os`, attr('id', str));

// The operating system of the VM, by its libosinfo id. Used for the logo.
const osId: Codec<string | undefined> = {
  schema: z.string().optional(),
  read: (node) => osIdPath.read(node),
  write(node, value) {
    if (value === osIdPath.read(node)) return;
    if (value === undefined) {
      delete node[LIBOSINFO];
      return;
    }
    osIdPath.write(node, value);
    asNode(node[LIBOSINFO])['@xmlns:libosinfo'] = LIBOSINFO_NAMESPACE;
  },
};

const MANAGEMENT = 'hyparvisor:management';
const MANAGEMENT_VERSION = '0.1';

// Marks the VM as managed by Hyparvisor, with the version of the format.
function writeManagement(metadata: XmlNode) {
  metadata[MANAGEMENT] = {
    ...asNode(metadata[MANAGEMENT]),
    '@xmlns:hyparvisor': 'https://hyparvisor.com/schema/v1',
    version: MANAGEMENT_VERSION,
  };
}
//#endregion metadata

const vmCodec = object({
  name: withDefault(childText('name', str), ''),
  // Empty for a VM that does not exist yet.
  uuid: withDefault(childText('uuid', str), ''),
  title: withDefault(childText('title', str), ''),
  description: withDefault(childText('description', str), ''),
  hypervisor: withDefault(attr('type', oneOf(['kvm', 'qemu'])), 'kvm'),
  memory,
  vcpuCount: withDefault(childText('vcpu', int), 1),
  osId: child('metadata', osId),
  osType: withDefault(
    child('os/type', text(oneOf(['hvm', 'linux', 'xen', 'exe']))),
    'hvm'
  ),
  osArch: withDefault(
    child('os/type', attr('arch', oneOf(['x86_64', 'i686', 'aarch64']))),
    'x86_64'
  ),
  bootDevices: child(
    'os',
    list('boot', withDefault(attr('dev', oneOf(bootDevices)), 'hd'))
  ),
  acpi: child('features', flag('acpi')),
  apic: child('features', flag('apic')),
  devices: child('devices', devicesCodec),
  // Shown on the dashboard: "pinned" in the list, "important" in full.
  pin: child(
    `metadata/${MANAGEMENT}`,
    childText('pin', oneOf(['pinned', 'important']))
  ),
  // The version of Hyparvisor's format, written on every save.
  hyparvisorVersion: readOnly(
    child(`metadata/${MANAGEMENT}`, childText('version', str))
  ),
});

export const vmDefinition = vmCodec.schema;
export type VmDefinition = Infer<typeof vmCodec>;
export type VmDefinitionInput = InferInput<typeof vmCodec>;

export function readVmDefinition(xml: string): VmDefinition {
  return vmCodec.read(parseXml(xml, 'domain'));
}

// What libvirt requires of a new VM. Defaults in the definition are not
// written, so they have to be here.
const NEW_VM: XmlNode = {
  '@type': 'kvm',
  os: { type: { '#text': 'hvm', '@arch': 'x86_64' } },
};

// Writes the definition onto the XML of the existing VM, or onto the
// template for a new VM.
export function writeVmDefinition(
  definition: VmDefinition,
  existingXml?: string
): string {
  const node = existingXml
    ? parseXml(existingXml, 'domain')
    : structuredClone(NEW_VM);
  vmCodec.write(node, definition);
  const metadata = asNode(node.metadata);
  writeManagement(metadata);
  node.metadata = metadata;
  return buildXml('domain', node);
}

export const vmState = z.enum(['undefined', 'shut off', 'running', 'paused']);
