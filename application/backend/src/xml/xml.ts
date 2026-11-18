import { XMLBuilder, XMLParser } from 'fast-xml-parser';

// A parsed XML element: attributes as "@name", text as "#text", children by
// tag name. A repeated child is an array, an empty element an empty string
// and an element with nothing but text the text itself.
export type XmlNode = Record<string, unknown>;

// One configuration for all libvirt XML, so that every model sees the same
// shapes. Values stay strings: the models decide what is a number, otherwise
// a VM named "2024" or a title "1.0" would turn into numbers.
const parser = new XMLParser({
  attributeNamePrefix: '@',
  ignoreAttributes: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

const builder = new XMLBuilder({
  attributeNamePrefix: '@',
  ignoreAttributes: false,
  suppressEmptyNode: true,
  format: true,
  indentBy: '  ',
});

// Parses a libvirt XML document and returns its root element, e.g. the
// <domain> of a domain XML.
export function parseXml(xml: string, root: string): XmlNode {
  const node = parser.parse(xml)?.[root];
  if (node == null) throw new Error(`XML without a <${root}> element.`);
  return typeof node === 'object' ? (node as XmlNode) : {};
}

export function buildXml(root: string, node: XmlNode): string {
  return builder.build({ [root]: node });
}
