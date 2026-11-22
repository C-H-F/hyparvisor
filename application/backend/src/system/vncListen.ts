import { z } from 'zod';
import os from 'node:os';
import { isIP } from 'node:net';
import { readVmDefinition, writeVmDefinition } from '../models/vm.js';
import type { GraphicsDevice } from '../models/graphics.js';

// Where the VNC displays of the VMs listen, without side effects. The
// address belongs to the host, not to a VM; vncSettings.ts stores it and
// writes it into the VMs.

// Only Hyparvisor itself reaches the displays, through its console.
export const VNC_DEFAULT = '127.0.0.1';

export const vncChoice = z.object({
  address: z.string(),
  // "Only Hyparvisor", "All network adapters" or the interface name.
  label: z.string(),
});

export const vncSettings = z.object({
  address: z.string(),
  choices: vncChoice.array(),
  // VMs whose display listens on another address, with that address.
  differing: z.object({ vm: z.string(), address: z.string() }).array(),
});
export type VncSettings = z.infer<typeof vncSettings>;

// The addresses a display can listen on: only Hyparvisor, every adapter, or
// one address of the host.
export function vncChoices(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
) {
  const choices = [
    { address: VNC_DEFAULT, label: 'Only Hyparvisor' },
    { address: '0.0.0.0', label: 'All network adapters' },
  ];
  for (const [name, addresses] of Object.entries(interfaces))
    for (const x of addresses ?? []) {
      if (x.internal) continue;
      // Link-local IPv6 addresses need a zone and change with the adapter.
      if (x.family === 'IPv6' && x.address.toLowerCase().startsWith('fe80:'))
        continue;
      choices.push({ address: x.address, label: name });
    }
  return choices;
}

// The XML of a VM with its VNC displays listening on address, or null if
// they do already.
export function withVncListen(xml: string, address: string) {
  const definition = readVmDefinition(xml);
  let changed = false;
  const devices = definition.devices.map((device) => {
    if (device.deviceType !== 'graphics') return device;
    const graphics = device as GraphicsDevice;
    if (graphics.graphicsDevice !== 'vnc') return device;
    if (graphics.listenAddress === address && graphics.listenType === 'address')
      return device;
    changed = true;
    return { ...graphics, listenType: 'address', listenAddress: address };
  });
  if (!changed) return null;
  return writeVmDefinition({ ...definition, devices }, xml);
}

// The listen addresses of the VNC displays of a VM.
export function vncAddresses(xml: string) {
  return readVmDefinition(xml)
    .devices.filter(
      (x) =>
        x.deviceType === 'graphics' &&
        (x as GraphicsDevice).graphicsDevice === 'vnc'
    )
    .map((x) => (x as GraphicsDevice).listenAddress ?? '');
}

// "127.0.0.1:0", ":0" or "[::1]:3" of virsh vncdisplay: where Hyparvisor
// connects to the display. Every adapter includes localhost.
export function vncTarget(display: string) {
  const match = /^(?:\[([^\]]+)\]|([^:\s]*)):(\d+)$/.exec(display.trim());
  if (!match) return null;
  const host = match[1] ?? match[2] ?? '';
  const port = 5900 + +match[3];
  if (host === '' || host === '0.0.0.0' || host === '::')
    return { host: '127.0.0.1', port };
  if (!isIP(host)) return null;
  return { host, port };
}
