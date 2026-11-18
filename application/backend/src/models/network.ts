import { z } from 'zod';
import {
  attr,
  bool,
  child,
  childText,
  type Codec,
  type Infer,
  type InferInput,
  list,
  object,
  oneOf,
  str,
  withDefault,
} from '../xml/codec.js';
import { buildXml, parseXml, type XmlNode } from '../xml/xml.js';

// A virtual network of libvirt, limited to what Hyparvisor can configure.
// Everything else in the XML, like IP ranges or DNS, is kept when saving.
// https://libvirt.org/formatnetwork.html

export const forwardModes = [
  'nat',
  'route',
  'open',
  'bridge',
  'private',
  'vepa',
  'passthrough',
  'hostdev',
] as const;

// <virtualport type="openvswitch"/> connects the network to an Open vSwitch
// bridge. Other virtual port types are left alone.
const virtualportType = child('virtualport', attr('type', str));
const openvswitch: Codec<boolean, boolean | undefined> = {
  schema: z.boolean().default(false),
  read: (node) => virtualportType.read(node) === 'openvswitch',
  write(node: XmlNode, value) {
    if (value) virtualportType.write(node, 'openvswitch');
    else if (virtualportType.read(node) === 'openvswitch')
      delete node.virtualport;
  },
};

const forwardFields = object({
  mode: attr('mode', oneOf(forwardModes)),
  dev: attr('dev', str),
  interfaces: list('interface', withDefault(attr('dev', str), '')),
});
const forward: typeof forwardFields = {
  ...forwardFields,
  write(node, value) {
    forwardFields.write(node, value);
    // libvirt only accepts the NAT settings in NAT mode.
    if (value?.mode !== 'nat') delete node.nat;
  },
};

const networkCodec = object({
  name: withDefault(childText('name', str), ''),
  // Empty for a network that does not exist yet.
  uuid: withDefault(childText('uuid', str), ''),
  title: withDefault(childText('title', str), ''),
  description: withDefault(childText('description', str), ''),
  ipv6: withDefault(attr('ipv6', bool()), false),
  bridge: child('bridge', object({ name: attr('name', str) })),
  // Without a mode, the network is isolated.
  forward: child('forward', forward),
  openvswitch,
});

export const networkDefinition = networkCodec.schema;
export type NetworkDefinition = Infer<typeof networkCodec>;
export type NetworkDefinitionInput = InferInput<typeof networkCodec>;

export function readNetworkDefinition(xml: string): NetworkDefinition {
  return networkCodec.read(parseXml(xml, 'network'));
}

// Writes the definition onto the XML of the existing network, or onto an
// empty one for a new network.
export function writeNetworkDefinition(
  definition: NetworkDefinition,
  existingXml?: string
): string {
  const node = existingXml ? parseXml(existingXml, 'network') : {};
  networkCodec.write(node, definition);
  return buildXml('network', node);
}
