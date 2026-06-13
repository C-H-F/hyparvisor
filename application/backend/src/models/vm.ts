import { z } from 'zod';
import bytes from 'bytes-iec';
import {
  Device,
  device,
  pushDevicesFromXml,
  pushDevicesToXml,
} from './device.js';
import { diskFromXml } from './disk.js';
import { graphicsFromXml } from './graphics.js';
import { interfaceFromXml } from './interface.js';
import { inputFromXml } from './input.js';

export const bootDevice = z.union([
  z.literal('fd'),
  z.literal('hd'),
  z.literal('cdrom'),
  z.literal('network'),
]);
export type BootDevice = z.infer<typeof bootDevice>;

export const vmDefinition = z.object({
  hyparvisorVersion: z.string().nullable(),
  id: z.number().nullable(),
  name: z.string(),
  uuid: z.string(),
  title: z.string(),
  description: z.string(),
  hypervisor: z.string(),
  memory: z.number(),
  vcpuCount: z.number(),
  devices: device.array(),
  osId: z.string().optional().nullable(),
  bootDevices: bootDevice.array().optional(),
  acpi: z.boolean().optional(),
  apic: z.boolean().optional(),
  osType: z
    .union([
      z.literal('hvm'),
      z.literal('linux'),
      z.literal('xenphv'),
      z.literal('exe'),
    ])
    .optional()
    .nullable(),
  osArch: z
    .union([z.literal('x86_64'), z.literal('i686')])
    .optional()
    .nullable(),
  _raw: z.unknown(),
});
export type VmDefinition = z.infer<typeof vmDefinition>;

export function parseVmDefinition(xmlData: any): VmDefinition {
  const hyparvisorVersion =
    xmlData?.metadata?.['hyparvisor:management']?.version ?? null;
  const name = xmlData?.name ?? '';
  const id = xmlData?.['@id'] == null ? null : +xmlData?.['@id'];
  const uuid = xmlData?.uuid ?? '';
  const osId =
    xmlData?.metadata?.['libosinfo:libosinfo']?.['libosinfo:os']?.['@id'] ??
    null;
  const memoryUnit = xmlData?.memory?.['@unit'] ?? 'KiB';
  const memorySize = xmlData?.memory?.['#text'] ?? '0';
  const memory = bytes.parse(memorySize + memoryUnit) ?? 0;
  const vcpuCount = +(xmlData?.vcpu?.['#text'] ?? '1');
  const title = xmlData?.title ?? '';
  const description = xmlData?.description ?? '';
  const hypervisor = xmlData?.['@type'] ?? '';

  const osType = xmlData?.os?.type?.['#text'];
  const osArch = xmlData?.os?.type?.['@arch'];
  const bootDevices: BootDevice[] = xmlData?.os?.boot
    ? (Array.isArray(xmlData.os.boot)
        ? xmlData.os.boot
        : [xmlData.os.boot]
      ).map((b: any) =>
        vmDefinition.shape.bootDevices.unwrap().element.parse(b?.['@dev'])
      )
    : [];

  // TODO: Use parse... functions here too!
  const devices = [] as Device[];
  pushDevicesFromXml(devices, xmlData.devices, 'disk', diskFromXml);
  pushDevicesFromXml(devices, xmlData.devices, 'graphics', graphicsFromXml);
  pushDevicesFromXml(devices, xmlData.devices, 'interface', interfaceFromXml);
  pushDevicesFromXml(devices, xmlData.devices, 'input', inputFromXml);

  return {
    hyparvisorVersion: hyparvisorVersion ? hyparvisorVersion + '' : null,
    name,
    id,
    uuid,
    osId,
    memory,
    vcpuCount,
    title,
    description,
    hypervisor,
    devices,
    osType: vmDefinition.shape.osType.parse(osType ?? 'hvm'),
    osArch: vmDefinition.shape.osArch.parse(osArch ?? 'x86_64'),
    bootDevices,
    acpi: !!xmlData?.features?.acpi,
    apic: !!xmlData?.features?.apic,
  };
}

export function serializeVmDefinition(def: Partial<VmDefinition>): any {
  const result: any = {
    '@type': def.hypervisor || 'qemu',
    name: def.name,
    uuid: def.uuid,
    memory: { '@unit': 'KiB', '#text': Math.ceil((def.memory ?? 1024) / 1024) },
    vcpu: { '#text': def.vcpuCount || 1 },
    title: def.title,
    description: def.description,
    os: {
      type: {
        '#text': def.osType || 'hvm',
        '@arch': def.osArch || 'x86_64',
      },
      boot: (def.bootDevices ?? []).map((dev) => ({
        '@dev': dev,
      })),
    },
    metadata: {
      'hyparvisor:management': {
        '@xmlns:hyparvisor': 'https://hyparvisor.com/schema/v1',
        version: '0.1',
      },
    },
    devices: {},
  };
  if (def.id !== null) result['@id'] = def.id;
  if (def.osId) {
    if (!result.metadata['libosinfo:libosinfo']) {
      result.metadata['libosinfo:libosinfo'] = {
        '@xmlns:libosinfo': 'http://libosinfo.org/xmlns/libvirt/domain/1.0',
        'libosinfo:os': { '@id': def.osId },
      };
    }
  }
  if (def.acpi) {
    result.features = result.features || {};
    result.features.acpi = {};
  }
  if (def.apic) {
    result.features = result.features || {};
    result.features.apic = {};
  }

  //TODO use seiralize... functions here!
  if (def.devices) pushDevicesToXml(def.devices, result);
  return result;
}

export function vmDefinitionFromXml(mutXmlData: any) {
  return parseVmDefinition(mutXmlData);
}
export function vmDefinitionToXml(mutDefinition: Partial<VmDefinition>) {
  return serializeVmDefinition(mutDefinition);
}

export const vmState = z.enum(['undefined', 'shut off', 'running', 'paused']);
