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

// A mouse, keyboard or tablet of a VM.
// https://libvirt.org/formatdomain.html#input-devices

export const inputCodec = object({
  deviceType: constant('input'),
  // Identifies the device when saving, see device.ts.
  key: readOnly(child('alias', attr('name', str))),
  inputDevice: attr(
    'type',
    oneOf(['mouse', 'keyboard', 'tablet', 'passthrough', 'evdev'])
  ),
  bus: attr('bus', oneOf(['usb', 'ps2', 'virtio', 'xen'])),
});

export type InputDevice = Infer<typeof inputCodec>;
