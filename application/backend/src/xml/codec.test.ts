import { describe, expect, test } from 'bun:test';
import {
  attr,
  bool,
  child,
  childText,
  flag,
  type Infer,
  type InferInput,
  int,
  list,
  object,
  oneOf,
  str,
  withDefault,
} from './codec.js';
import { buildXml, parseXml } from './xml.js';

const disk = object({
  type: attr('type', oneOf(['file', 'block'])),
  readonly: flag('readonly'),
  target: child(
    'target',
    object({
      dev: attr('dev', str),
      tray: attr('tray', bool('open', 'closed')),
    })
  ),
  index: child('source', attr('index', int)),
});

describe('reading', () => {
  test('reads attributes, flags and children', () => {
    const node = parseXml(
      `<disk type="file"><readonly/><target dev="vda" tray="closed"/>` +
        `<source file="/a.qcow2" index="0"/></disk>`,
      'disk'
    );
    expect(disk.read(node)).toEqual({
      type: 'file',
      readonly: true,
      target: { dev: 'vda', tray: false },
      index: 0,
    });
  });

  test('leaves out what is missing', () => {
    expect(disk.read(parseXml('<disk/>', 'disk'))).toEqual({
      readonly: false,
      target: {},
    });
  });

  test('passes unknown enum values through', () => {
    expect(disk.read(parseXml('<disk type="nvme"/>', 'disk')).type).toBe(
      'nvme'
    );
  });

  test('ignores invalid numbers and booleans', () => {
    const node = parseXml(
      '<disk><target tray="half"/><source index="x"/></disk>',
      'disk'
    );
    expect(disk.read(node)).toEqual({ readonly: false, target: {} });
  });

  test('reads text with and without attributes', () => {
    const vcpu = childText('vcpu', int);
    expect(vcpu.read(parseXml('<d><vcpu>2</vcpu></d>', 'd'))).toBe(2);
    expect(
      vcpu.read(parseXml('<d><vcpu placement="static">4</vcpu></d>', 'd'))
    ).toBe(4);
  });
});

describe('writing', () => {
  test('keeps what the codec does not own', () => {
    const node = parseXml(
      `<disk type="file" device="disk"><target dev="vda" bus="virtio"/>` +
        `<iotune><total_bytes_sec>1</total_bytes_sec></iotune></disk>`,
      'disk'
    );
    disk.write(node, {
      type: 'block',
      readonly: true,
      target: { dev: 'vdb' },
    });
    expect(buildXml('disk', node)).toBe(
      buildXml(
        'disk',
        parseXml(
          `<disk type="block" device="disk"><target dev="vdb" bus="virtio"/>` +
            `<iotune><total_bytes_sec>1</total_bytes_sec></iotune>` +
            `<readonly/></disk>`,
          'disk'
        )
      )
    );
  });

  test('writes 0 and false', () => {
    const node = {};
    disk.write(node, { readonly: false, target: { tray: false }, index: 0 });
    expect(node).toEqual({
      target: { '@tray': 'closed' },
      source: { '@index': '0' },
    });
  });

  test('removes owned values and empty elements', () => {
    const node = parseXml(
      '<disk type="file"><readonly/><target dev="vda"/><source file="/a" index="1"/></disk>',
      'disk'
    );
    disk.write(node, { readonly: false, target: {} });
    expect(node).toEqual({ source: { '@file': '/a' } });
  });

  test('creates missing elements', () => {
    const node = {};
    child('a/b', attr('c', str)).write(node, 'x');
    expect(node).toEqual({ a: { b: { '@c': 'x' } } });
  });

  test('keeps the attributes of a text element', () => {
    const node = parseXml('<d><vcpu placement="static">2</vcpu></d>', 'd');
    childText('vcpu', int).write(node, 8);
    expect(node).toEqual({ vcpu: { '#text': '8', '@placement': 'static' } });
  });
});

describe('list', () => {
  const boot = list('boot', attr('dev', str));

  test('reads one or several elements', () => {
    expect(boot.read(parseXml('<os><boot dev="hd"/></os>', 'os'))).toEqual([
      'hd',
    ]);
    expect(
      boot.read(parseXml('<os><boot dev="hd"/><boot dev="cdrom"/></os>', 'os'))
    ).toEqual(['hd', 'cdrom']);
    expect(boot.read(parseXml('<os/>', 'os'))).toEqual([]);
  });

  test('writes onto the existing elements and removes surplus ones', () => {
    const node = parseXml(
      '<os><type>hvm</type><boot dev="hd" x="1"/><boot dev="cdrom"/></os>',
      'os'
    );
    boot.write(node, ['network']);
    expect(node).toEqual({
      type: 'hvm',
      boot: [{ '@dev': 'network', '@x': '1' }],
    });
    boot.write(node, []);
    expect(node).toEqual({ type: 'hvm' });
  });
});

describe('withDefault', () => {
  const title = withDefault(childText('title', str), '');

  test('reads the default if missing', () => {
    expect(title.read({})).toBe('');
  });

  test('removes the element when writing the default', () => {
    const node = parseXml('<d><title>x</title></d>', 'd');
    title.write(node, '');
    expect(node).toEqual({});
  });

  test('leaves XML without a value without', () => {
    const device = withDefault(attr('device', str), 'disk');
    const node = {};
    device.write(node, 'disk');
    device.write(node, undefined);
    expect(node).toEqual({});
  });

  test('writes the default over another value', () => {
    const device = withDefault(attr('device', str), 'disk');
    const node = parseXml('<disk device="cdrom"/>', 'disk');
    device.write(node, 'disk');
    expect(node).toEqual({ '@device': 'disk' });
  });

  test('keeps the attributes of a text element', () => {
    const vcpu = withDefault(childText('vcpu', int), 1);
    const node = parseXml('<d><vcpu placement="static">2</vcpu></d>', 'd');
    vcpu.write(node, 1);
    expect(node).toEqual({ vcpu: { '#text': '1', '@placement': 'static' } });
  });
});

describe('schema', () => {
  test('fills in what reading always returns', () => {
    expect(disk.schema.parse({})).toEqual({ readonly: false, target: {} });
    expect(withDefault(childText('t', str), '').schema.parse(undefined)).toBe(
      ''
    );
    expect(list('b', attr('d', str)).schema.parse(undefined)).toEqual([]);
  });

  test('rejects wrong types', () => {
    expect(() => disk.schema.parse({ readonly: 'yes' })).toThrow();
    expect(() => disk.schema.parse({ index: '1' })).toThrow();
  });

  test('accepts unknown enum values', () => {
    expect(
      disk.schema.parse({ type: 'nvme', readonly: false, target: {} }).type
    ).toBe('nvme');
  });
});

describe('types', () => {
  test('infer optional and required fields', () => {
    type Disk = Infer<typeof disk>;
    const minimal: Disk = { readonly: true, target: {} };
    // @ts-expect-error readonly is required, as a flag is always read.
    const missing: Disk = { target: {} };
    // @ts-expect-error index is a number.
    const wrong: Disk = { readonly: true, target: {}, index: '1' };
    expect([minimal, missing, wrong]).toHaveLength(3);
  });

  test('allow input to leave out defaults', () => {
    const input: InferInput<typeof disk> = {};
    expect(input).toEqual({});
  });
});
