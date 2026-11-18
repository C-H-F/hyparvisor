import { z } from 'zod';
import { nanoid } from 'nanoid';
import { asNode, type Codec, toArray } from '../xml/codec.js';
import type { XmlNode } from '../xml/xml.js';
import { diskCodec } from './disk.js';
import { graphicsCodec } from './graphics.js';
import { inputCodec } from './input.js';
import { interfaceCodec } from './interface.js';

// The devices Hyparvisor manages, by element name. Other devices, like
// controllers or video cards, are not part of the model and stay as they
// are when saving.
const kinds = {
  disk: diskCodec,
  interface: interfaceCodec,
  graphics: graphicsCodec,
  input: inputCodec,
};
type Kind = keyof typeof kinds;

// libvirt keeps aliases starting with "ua-" in the persistent
// configuration. They identify a device when saving. <graphics> has no
// alias and is identified by its position.
const ALIAS_PREFIX = 'ua-hyp-';
const kindsWithAlias = new Set<Kind>(['disk', 'interface', 'input']);

export const device = z.union([
  diskCodec.schema,
  interfaceCodec.schema,
  graphicsCodec.schema,
  inputCodec.schema,
]);
export type Device = z.infer<typeof device>;

function aliasOf(node: unknown) {
  const name = asNode(asNode(node).alias)['@name'];
  return typeof name === 'string' ? name : undefined;
}

// The key of a device without alias: its position among the devices of
// its kind.
const positionKey = (kind: Kind, index: number) => `${kind}#${index}`;

// The devices in <devices>. Every device gets a key: its alias, or its
// position if it has none.
//
// Writing matches the devices to the existing elements by key and writes
// onto them, so settings Hyparvisor does not know stay. Devices without
// key are new. Elements without a device in the model are removed. Every
// device that can have one gets an alias, so that it is found again even
// if the order changes.
export const devicesCodec: Codec<Device[], z.input<typeof device>[] | undefined> =
  {
    schema: z.array(device).default([]),
    read(node) {
      const result: Device[] = [];
      for (const kind of Object.keys(kinds) as Kind[])
        toArray(node[kind]).forEach((element, index) => {
          const value = kinds[kind].read(asNode(element)) as Device;
          result.push({ ...value, key: value.key ?? positionKey(kind, index) });
        });
      return result;
    },
    write(node, devices) {
      for (const kind of Object.keys(kinds) as Kind[]) {
        const byKey = new Map<string, unknown>();
        toArray(node[kind]).forEach((element, index) => {
          const alias = aliasOf(element);
          if (alias) byKey.set(alias, element);
          byKey.set(positionKey(kind, index), element);
        });
        const codec = kinds[kind] as Codec<Device>;
        const elements = (devices ?? [])
          .filter((x) => x.deviceType === kind)
          .map((value) => {
            const existing = value.key ? byKey.get(value.key) : undefined;
            // A key used twice still gives only one element.
            if (value.key) byKey.delete(value.key);
            const element: XmlNode = structuredClone(asNode(existing));
            codec.write(element, value);
            if (kindsWithAlias.has(kind) && !aliasOf(element))
              element.alias = { '@name': ALIAS_PREFIX + nanoid(12) };
            return element;
          });
        if (elements.length > 0) node[kind] = elements;
        else delete node[kind];
      }
    },
  };
