import { z } from 'zod';
import type { XmlNode } from './xml.js';

// Codecs map between parsed libvirt XML and the models of Hyparvisor. Each
// model is declared once from small building blocks, which gives every
// model the same behavior:
//
// - Reading never fails on content Hyparvisor does not know. Unknown enum
//   values are passed through as strings.
// - Writing changes the XML in place and only touches what the codec owns.
//   Everything else in the node stays as it is, so nothing is lost.
// - A value that is undefined removes what the codec owns. Elements that
//   become empty are removed as well.
// - 0, false and "" are values like any other.
// - The Zod schema for tRPC and OpenAPI comes from the same declaration.
//   Values that reading always returns, like flags, lists and objects, have
//   a default in the schema, so that input may leave them out.

// T is the model value, I what the schema accepts as input.
export interface Codec<T, I = T> {
  readonly schema: z.ZodType<T, z.ZodTypeDef, I>;
  read(node: XmlNode): T;
  write(node: XmlNode, value: T | undefined): void;
}

export type Infer<C> = C extends Codec<infer T, any> ? T : never;
export type InferInput<C> = C extends Codec<any, infer I> ? I : never;

// Converts between the text of an attribute or element and a model value.
export interface Conversion<T> {
  readonly schema: z.ZodType<T>;
  // undefined if the text is no valid value.
  parse(text: string): T | undefined;
  format(value: T): string;
}

//#region conversions
export const str: Conversion<string> = {
  schema: z.string(),
  parse: (text) => text,
  format: (value) => value,
};

export const int: Conversion<number> = {
  schema: z.number().int(),
  parse: (text) => (/^\s*[-+]?\d+\s*$/.test(text) ? +text : undefined),
  format: (value) => String(Math.trunc(value)),
};

// libvirt writes booleans as yes/no, on/off or open/closed.
export function bool(on = 'yes', off = 'no'): Conversion<boolean> {
  return {
    schema: z.boolean(),
    parse: (text) => (text === on ? true : text === off ? false : undefined),
    format: (value) => (value ? on : off),
  };
}

// A string with known values. Other values are kept as they are, so that a
// newer libvirt does not break reading.
export function oneOf<const T extends readonly [string, ...string[]]>(
  values: T
): Conversion<T[number] | (string & {})> {
  return {
    schema: z.union([z.enum(values), z.string()]) as z.ZodType<
      T[number] | (string & {})
    >,
    parse: (text) => text,
    format: (value) => value,
  };
}
//#endregion conversions

//#region helpers
// An element as node, whatever shape the parser gave it.
export function asNode(value: unknown): XmlNode {
  if (Array.isArray(value)) return asNode(value[0]);
  if (value && typeof value === 'object') return value as XmlNode;
  if (typeof value === 'string' && value !== '') return { '#text': value };
  return {};
}

// The elements of a child that may appear once or more.
export function toArray(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function isEmptyNode(node: XmlNode) {
  return Object.keys(node).length === 0;
}

// Sets or removes a child, removing it when it has become empty.
function setChild(node: XmlNode, tag: string, child: XmlNode) {
  const existing = node[tag];
  if (Array.isArray(existing)) {
    if (isEmptyNode(child)) existing.splice(0, 1);
    else existing[0] = child;
    if (existing.length === 0) delete node[tag];
  } else if (isEmptyNode(child)) delete node[tag];
  else node[tag] = child;
}
//#endregion helpers

//#region codecs
// An attribute of the node.
export function attr<T>(
  name: string,
  conversion: Conversion<T>
): Codec<T | undefined> {
  const key = '@' + name;
  return {
    schema: conversion.schema.optional(),
    read: (node) =>
      typeof node[key] === 'string'
        ? conversion.parse(node[key] as string)
        : undefined,
    write(node, value) {
      if (value === undefined) delete node[key];
      else node[key] = conversion.format(value);
    },
  };
}

// The text content of the node.
export function text<T>(conversion: Conversion<T>): Codec<T | undefined> {
  return {
    schema: conversion.schema.optional(),
    read: (node) =>
      typeof node['#text'] === 'string'
        ? conversion.parse(node['#text'] as string)
        : undefined,
    write(node, value) {
      const formatted = value === undefined ? '' : conversion.format(value);
      if (formatted === '') delete node['#text'];
      else node['#text'] = formatted;
    },
  };
}

// Applies a codec to a child element, given as "tag" or "tag/subtag". Only
// the first element is used if there are several.
export function child<T, I>(path: string, codec: Codec<T, I>): Codec<T, I> {
  const [tag, ...rest] = path.split('/');
  const inner = rest.length > 0 ? child(rest.join('/'), codec) : codec;
  return {
    schema: inner.schema,
    read: (node) => inner.read(asNode(node[tag])),
    write(node, value) {
      const element = asNode(node[tag]);
      inner.write(element, value);
      setChild(node, tag, element);
    },
  };
}

// The text of a child element, like <name>vm</name>.
export function childText<T>(
  tag: string,
  conversion: Conversion<T>
): Codec<T | undefined> {
  return child(tag, text(conversion));
}

// Whether an empty child element exists, like <acpi/>.
export function flag(tag: string): Codec<boolean, boolean | undefined> {
  return {
    schema: z.boolean().default(false),
    read: (node) => node[tag] !== undefined,
    write(node, value) {
      if (!value) delete node[tag];
      else if (node[tag] === undefined) node[tag] = '';
    },
  };
}

type Shape = Record<string, Codec<any, any>>;
type ObjectSchema<S extends Shape> = z.ZodObject<{
  [K in keyof S]: S[K]['schema'];
}>;
type ObjectOf<S extends Shape> = z.output<ObjectSchema<S>>;

// Several codecs on the same node, as one object. Reading always returns
// an object, with the fields that were found.
export function object<S extends Shape>(
  shape: S
): Codec<ObjectOf<S>, z.input<ObjectSchema<S>> | undefined> {
  const schemaShape: z.ZodRawShape = {};
  for (const key in shape) schemaShape[key] = shape[key].schema;
  return {
    schema: z.object(schemaShape).default({}) as any,
    read(node) {
      const result: Record<string, unknown> = {};
      for (const key in shape) {
        const value = shape[key].read(node);
        if (value !== undefined) result[key] = value;
      }
      return result as ObjectOf<S>;
    },
    write(node, value) {
      for (const key in shape)
        shape[key].write(node, (value as Record<string, unknown>)?.[key]);
    },
  };
}

// A repeated child element, like <boot dev="hd"/><boot dev="cdrom"/>. The
// values are written onto the existing elements in order, so attributes the
// codec does not own stay. Surplus elements are removed.
export function list<T, I>(
  tag: string,
  item: Codec<T, I>
): Codec<T[], I[] | undefined> {
  return {
    schema: z.array(item.schema).default([]),
    read: (node) => toArray(node[tag]).map((x) => item.read(asNode(x))),
    write(node, values) {
      const existing = toArray(node[tag]);
      const result = (values ?? []).map((value, i) => {
        const element = { ...asNode(existing[i]) };
        item.write(element, value);
        return element;
      });
      if (result.length === 0) delete node[tag];
      else node[tag] = result;
    },
  };
}

// A value that is used when the XML has none. Writing the default to XML
// without a value leaves it without. Writing it over another value writes
// it explicitly: our default need not be the one of libvirt, and removing
// the text of an element like <vcpu placement="static">2</vcpu> would
// leave an invalid element. An empty text, like an empty title, still
// removes its element.
export function withDefault<T>(
  codec: Codec<T | undefined>,
  fallback: T
): Codec<T, T | undefined> {
  return {
    schema: (codec.schema as z.ZodOptional<z.ZodType<T>>)
      .unwrap()
      .default(fallback as any) as any,
    read: (node) => codec.read(node) ?? fallback,
    write(node, value) {
      const target = value ?? fallback;
      if (target === fallback && codec.read(node) === undefined) return;
      codec.write(node, target);
    },
  };
}

// A value that is not in the XML but given by the context, like the type
// of a device, which is the name of its element.
export function constant<const T extends string>(value: T): Codec<T> {
  return {
    schema: z.literal(value) as z.ZodType<T>,
    read: () => value,
    write() {},
  };
}

// A codec that only reads. Writing leaves the XML unchanged, e.g. for
// values libvirt manages itself.
export function readOnly<T, I>(codec: Codec<T, I>): Codec<T, I> {
  return { schema: codec.schema, read: codec.read, write() {} };
}
//#endregion codecs
