import {
  attr,
  child,
  constant,
  type Infer,
  object,
  oneOf,
  readOnly,
  str,
} from '../xml/codec.js';

// A network adapter of a VM.
// https://libvirt.org/formatdomain.html#network-interfaces

export const interfaceCodec = object({
  deviceType: constant('interface'),
  // Identifies the device when saving, see device.ts.
  key: readOnly(child('alias', attr('name', str))),
  interfaceType: attr(
    'type',
    oneOf([
      'network',
      'bridge',
      'direct',
      'user',
      'ethernet',
      'vhostuser',
      'hostdev',
    ])
  ),
  // Assigned by libvirt if missing.
  macAddress: child('mac', attr('address', str)),
  // For type network.
  sourceNetwork: child('source', attr('network', str)),
  // For type bridge.
  sourceBridge: child('source', attr('bridge', str)),
  model: child(
    'model',
    attr(
      'type',
      oneOf([
        // 1 Gbit/s and faster
        'virtio',
        'e1000',
        'e1000e',
        // 10/100 Mbit/s
        'i82551',
        'i82557b',
        'i82559er',
        'rtl8139',
        'pcnet',
        // 10 Mbit/s
        'ne2k_isa',
        'ne2k_pci',
      ])
    )
  ),
});

export type InterfaceDevice = Infer<typeof interfaceCodec>;
