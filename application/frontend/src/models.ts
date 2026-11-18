import { client } from '@/trpc-client';
export type VmList = Awaited<ReturnType<typeof client.vm.list.query>>;
export type VmInfo = Awaited<ReturnType<typeof client.vm.getInfo.query>>;
export type VmDefinition = Awaited<
  ReturnType<typeof client.vm.getDefinition.query>
>;
export type Device = VmDefinition['devices'][0];
export type GraphicsDevice = Extract<Device, { deviceType: 'graphics' }>;
// The VNC fields are part of every graphics device, set for type vnc.
export type VncGraphicsDevice = GraphicsDevice;

export type Network = Awaited<
  ReturnType<typeof client.vm.getNetworks.query>
>[0];

export type AccountDetails = Awaited<
  ReturnType<typeof client.user.getAccountDetails.query>
>;
export function makeDefaultAccountDetails(): AccountDetails {
  return {
    email: '',
    permissions: [],
    passwordExpiration: null,
    role: 'User',
    home: '',
    sessions: [],
  };
}

export type NetworkInterface = Awaited<
  ReturnType<typeof client.system.getNetworkInterfaces.query>
>[0];

export type NetworkDefinition = Awaited<
  ReturnType<typeof client.vm.getNetworkDefinition.query>
>;
export function makeDefaultNetworkDefinition(): NetworkDefinition {
  return {
    name: '',
    title: '',
    description: '',
    forward: { mode: 'hostdev', interfaces: [] },
    bridge: {},
    ipv6: false,
    uuid: '',
    openvswitch: false,
  };
}
