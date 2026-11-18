import { z } from 'zod';
import {
  attr,
  child,
  type Codec,
  constant,
  flag,
  type Infer,
  object,
  oneOf,
  readOnly,
  str,
  withDefault,
} from '../xml/codec.js';
import type { XmlNode } from '../xml/xml.js';

// A disk, CD-ROM or floppy drive of a VM.
// https://libvirt.org/formatdomain.html#hard-drives-floppy-disks-cdroms

// The attribute of <source> that holds the path, by disk type.
const sourceAttributes = { file: '@file', block: '@dev', dir: '@dir' } as const;
type SourceType = keyof typeof sourceAttributes;
const sourceTypes = Object.keys(sourceAttributes) as SourceType[];

// The path of a local disk. Other sources, like network disks, are not
// changed.
const source: Codec<{ type: SourceType; value: string } | undefined> = {
  schema: z
    .object({
      type: z.enum(sourceTypes as [SourceType, ...SourceType[]]),
      value: z.string(),
    })
    .optional(),
  read(node: XmlNode) {
    for (const type of sourceTypes) {
      const value = node[sourceAttributes[type]];
      if (typeof value === 'string') return { type, value };
    }
    return undefined;
  },
  write(node: XmlNode, value) {
    for (const type of sourceTypes) delete node[sourceAttributes[type]];
    if (value) node[sourceAttributes[value.type]] = value.value;
  },
};

export const diskCodec = object({
  deviceType: constant('disk'),
  // Identifies the device when saving, see device.ts.
  key: readOnly(child('alias', attr('name', str))),
  type: attr(
    'type',
    oneOf(['file', 'block', 'dir', 'network', 'volume', 'nvme', 'vhostuser'])
  ),
  device: withDefault(
    attr('device', oneOf(['disk', 'cdrom', 'floppy', 'lun'])),
    'disk'
  ),
  // Without a source, a CD-ROM or floppy drive is empty.
  source: child('source', source),
  driver: child(
    'driver',
    object({
      name: attr('name', str),
      type: attr('type', oneOf(['raw', 'qcow2', 'bochs', 'qed'])),
      cache: attr(
        'cache',
        oneOf([
          'default',
          'none',
          'writethrough',
          'writeback',
          'directsync',
          'unsafe',
        ])
      ),
      io: attr('io', oneOf(['threads', 'native', 'io_uring'])),
      discard: attr('discard', oneOf(['ignore', 'unmap'])),
    })
  ),
  target: child(
    'target',
    object({
      dev: attr('dev', str),
      bus: attr(
        'bus',
        oneOf(['ide', 'scsi', 'virtio', 'xen', 'usb', 'sata', 'sd', 'fdc'])
      ),
    })
  ),
  readonly: flag('readonly'),
});

export type DiskDevice = Infer<typeof diskCodec>;
