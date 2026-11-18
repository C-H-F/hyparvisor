import {
  attr,
  bool,
  child,
  constant,
  type Infer,
  int,
  object,
  oneOf,
  readOnly,
  str,
} from '../xml/codec.js';

// The display of a VM. Hyparvisor shows VNC displays.
// https://libvirt.org/formatdomain.html#graphical-framebuffers

const graphicsFields = object({
  deviceType: constant('graphics'),
  // Identifies the device when saving, see device.ts. <graphics> has no
  // alias, so the key is always its position.
  key: readOnly(child('alias', attr('name', str))),
  graphicsDevice: attr(
    'type',
    oneOf(['vnc', 'spice', 'sdl', 'rdp', 'dbus', 'egl-headless'])
  ),
  // -1 with autoport until the VM runs.
  port: attr('port', int),
  autoport: attr('autoport', bool()),
  listenType: child('listen', attr('type', str)),
  listenAddress: child('listen', attr('address', str)),
});

export const graphicsCodec: typeof graphicsFields = {
  ...graphicsFields,
  read(node) {
    const result = graphicsFields.read(node);
    // Older XML has the address only as attribute.
    if (result.listenAddress === undefined && typeof node['@listen'] === 'string')
      result.listenAddress = node['@listen'];
    return result;
  },
  write(node, value) {
    graphicsFields.write(node, value);
    // libvirt also writes the address as attribute and rejects the XML if
    // it differs from the <listen> element.
    if (node['@listen'] !== undefined) {
      if (value?.listenAddress === undefined) delete node['@listen'];
      else node['@listen'] = value.listenAddress;
    }
  },
};

export type GraphicsDevice = Infer<typeof graphicsCodec>;
