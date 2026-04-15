import { z } from 'zod';
import { isEmptyObject } from '../utils.js';
import { DeepPartial } from '../../../common/src/utils.js';

const forwardNat = z.object({
  mode: z.literal('nat'),
  dev: z.string().optional(),
  natAddressStart: z.string().optional(),
  natAddressEnd: z.string().optional(),
  natPortStart: z.number().optional(),
  natPortEnd: z.number().optional(),
  ipv6: z.boolean().optional(),
});
const forwardRoute = z.object({
  mode: z.literal('route'),
  dev: z.string().optional(),
  //TODO: nwfilter rules
});
const forwardOpen = z.object({
  mode: z.literal('open'),
});
const forwardBridge = z.object({
  mode: z.literal('bridge'),
  dev: z.string().optional(),
  interfaces: z.string().array().optional(),
});
const forwardPrivate = z.object({
  mode: z.literal('private'),
  interfaces: z.string().array().optional(),
});
const forwardVepa = z.object({
  mode: z.literal('vepa'),
  interfaces: z.string().array().optional(),
});
const forwardPassthrough = z.object({
  mode: z.literal('passthrough'),
  dev: z.string().optional(),
  interfaces: z.string().array().optional(),
});
const forwardHostdev = z.object({
  mode: z.literal('hostdev'),
});

export const networkDefinition = z.object({
  name: z.string(),
  uuid: z.string(),
  ipv6: z.boolean(),
  trustGuestRxFilters: z.boolean().optional(),
  title: z.string(),
  description: z.string(),
  bridge: z.object({
    name: z.string(),
    spanningTree: z.boolean().optional(),
    delay: z.number().optional(),
    macTableManager: z
      .union([z.literal('kernel'), z.literal('libvirt')])
      .optional(),
    zone: z.string().optional(),
  }),
  forward: z.discriminatedUnion('mode', [
    forwardNat,
    forwardRoute,
    forwardOpen,
    forwardBridge,
    forwardPrivate,
    forwardVepa,
    forwardPassthrough,
    forwardHostdev,
  ]),
  mtu: z.number().optional(),
  openvswitch: z.boolean().optional(),
  _raw: z.any(),
});
export type NetworkDefinition = z.infer<typeof networkDefinition>;

export function networkDefinitionFromXml(mutXmlData: unknown) {
  if (!mutXmlData || typeof mutXmlData !== 'object') return null;
  const result = {} as NetworkDefinition;
  if ('name' in mutXmlData) {
    result.name = mutXmlData.name + '';
    delete mutXmlData['name'];
  }
  if ('uuid' in mutXmlData) {
    result.uuid = mutXmlData.uuid + '';
    delete mutXmlData['uuid'];
  }
  if ('@ipv6' in mutXmlData) {
    result.ipv6 = mutXmlData['@ipv6'] === 'yes';
    delete mutXmlData['@ipv6'];
  }
  if ('@trustGuestRxFilters' in mutXmlData) {
    result.trustGuestRxFilters = mutXmlData['@trustGuestRxFilters'] === 'yes';
    delete mutXmlData['@trustGuestRxFilters'];
  }
  if ('title' in mutXmlData) {
    result.title = mutXmlData.title + '';
    delete mutXmlData['title'];
  }
  if ('description' in mutXmlData) {
    result.description = mutXmlData.description + '';
    delete mutXmlData['description'];
  }
  //metadata
  //@trustGuestRxFilters
  if (
    'bridge' in mutXmlData &&
    mutXmlData.bridge &&
    typeof mutXmlData.bridge === 'object'
  ) {
    result.bridge = {} as NetworkDefinition['bridge'];
    if ('@name' in mutXmlData.bridge) {
      result.bridge.name = mutXmlData.bridge['@name'] + '';
      delete mutXmlData.bridge['@name'];
    }
    if ('@stp' in mutXmlData.bridge) {
      result.bridge.spanningTree = mutXmlData.bridge['@stp'] === 'on';
      delete mutXmlData.bridge['@stp'];
    }
    if ('@delay' in mutXmlData.bridge) {
      result.bridge.delay = +(mutXmlData.bridge['@delay'] + '');
      delete mutXmlData.bridge['@delay'];
    }
    if ('@macTableManager' in mutXmlData.bridge) {
      result.bridge.macTableManager = (mutXmlData.bridge['@macTableManager'] +
        '') as NetworkDefinition['bridge']['macTableManager'];
      delete mutXmlData.bridge['@macTableManager'];
    }
    if ('@zone' in mutXmlData.bridge) {
      result.bridge.zone = mutXmlData.bridge['@zone'] + '';
      delete mutXmlData.bridge['@zone'];
    }
    if (isEmptyObject(mutXmlData.bridge)) delete mutXmlData['bridge'];
  }
  if (
    'mtu' in mutXmlData &&
    mutXmlData.mtu &&
    typeof mutXmlData.mtu === 'object'
  ) {
    if ('@size' in mutXmlData.mtu) {
      result.mtu = +(mutXmlData.mtu['@size'] + '');
      delete mutXmlData.mtu['@size'];
    }
    if (isEmptyObject(mutXmlData.mtu)) delete mutXmlData['mtu'];
  }
  if (
    'forward' in mutXmlData &&
    mutXmlData.forward &&
    typeof mutXmlData.forward === 'object'
  ) {
    const mutXmlForward = mutXmlData.forward;
    result.forward = {} as NetworkDefinition['forward'];
    let mode = '';
    if ('@mode' in mutXmlForward) {
      mode = mutXmlForward['@mode'] + '';
      delete mutXmlForward['@mode'];
    }

    if (mode === 'nat') {
      const nat = {} as z.infer<typeof forwardNat>;
      nat.mode = 'nat';

      if ('@dev' in mutXmlForward) {
        nat.dev = mutXmlForward['@dev'] + '';
        delete mutXmlForward['@dev'];
      }
      if (
        'address' in mutXmlForward &&
        mutXmlForward.address &&
        typeof mutXmlForward.address === 'object'
      ) {
        if ('@start' in mutXmlForward.address) {
          nat.natAddressStart = mutXmlForward.address['@start'] + '';
          delete mutXmlForward.address['@start'];
        }
        if ('@end' in mutXmlForward.address) {
          nat.natAddressEnd = mutXmlForward.address['@end'] + '';
          delete mutXmlForward.address['@end'];
        }
        if (isEmptyObject(mutXmlForward.address)) delete mutXmlForward.address;
      }
      if (
        'port' in mutXmlForward &&
        mutXmlForward.port &&
        typeof mutXmlForward.port === 'object'
      ) {
        if ('@start' in mutXmlForward.port) {
          nat.natPortStart = +(mutXmlForward.port['@start'] + '');
          delete mutXmlForward.port['@start'];
        }
        if ('@end' in mutXmlForward.port) {
          nat.natPortEnd = +(mutXmlForward.port['@end'] + '');
          delete mutXmlForward.port['@end'];
        }
        if (isEmptyObject(mutXmlForward.port)) delete mutXmlForward.port;
      }
      if ('@ipv6' in mutXmlForward) {
        nat.ipv6 = mutXmlForward['@ipv6'] === 'yes';
        delete mutXmlForward['@ipv6'];
      }
      result.forward = nat;
    } else if (mode === 'route') {
      const route = {} as z.infer<typeof forwardRoute>;
      route.mode = 'route';
      if ('@dev' in mutXmlForward) {
        route.dev = mutXmlForward['@dev'] + '';
        delete mutXmlForward['@dev'];
      }
      result.forward = route;
    } else if (mode === 'open') {
      result.forward = { mode: 'open' };
    } else if (mode === 'bridge') {
      const bridge = {} as z.infer<typeof forwardBridge>;
      bridge.mode = 'bridge';
      bridge.interfaces = [];
      if ('@dev' in mutXmlForward) {
        bridge.dev = mutXmlForward['@dev'] + '';
        delete mutXmlForward['@dev'];
      }
      result.forward = bridge;
    } else if (mode === 'private') {
      const fwdPrivate = {} as z.infer<typeof forwardPrivate>;
      fwdPrivate.mode = 'private';
      fwdPrivate.interfaces = [];
      result.forward = fwdPrivate;
    } else if (mode === 'vepa') {
      const vepa = {} as z.infer<typeof forwardVepa>;
      vepa.mode = 'vepa';
      vepa.interfaces = [];
      result.forward = vepa;
    } else if (mode === 'passthrough') {
      const passthrough = {} as z.infer<typeof forwardPassthrough>;
      passthrough.mode = 'passthrough';
      if ('@dev' in mutXmlForward) {
        passthrough.dev = mutXmlForward['@dev'] + '';
        delete mutXmlForward['@dev'];
      }
      passthrough.interfaces = [];
      result.forward = passthrough;
    } else if (mode === 'hostdev') {
      result.forward = { mode: 'hostdev' };
    }

    if ('interface' in mutXmlData.forward) {
      if (
        'interface' in mutXmlForward &&
        mutXmlForward.interface &&
        typeof mutXmlForward.interface === 'object' &&
        'interfaces' in result.forward
      )
        result.forward.interfaces = interfacesFromXml(mutXmlForward.interface);

      if (
        Array.isArray(mutXmlData.forward.interface) &&
        mutXmlData.forward.interface.length === 0
      )
        delete mutXmlData.forward['interface'];
      else if (isEmptyObject(mutXmlData.forward.interface))
        delete mutXmlData.forward['interface'];
    }
    if (isEmptyObject(mutXmlData.forward)) delete mutXmlData.forward;
  }
  if ((mutXmlData as any).virtualport?.['@type'] === 'openvswitch')
    result.openvswitch = true;
  //TODO continue with domain

  //https://libvirt.org/formatnetwork.html
  result._raw = mutXmlData;

  console.log('NETWORK', result);

  return result;
}

export function networkDefinitionToXml(
  networkDefinition: DeepPartial<NetworkDefinition>
) {
  const def = networkDefinition;
  const result: any = def['_raw'] ?? {};
  delete def['_raw'];
  if (def.name != null) result['name'] = def.name;
  if (def.uuid != null) result['uuid'] = def.uuid;
  if (def.ipv6 != null) result['@ipv6'] = def.ipv6 ? 'yes' : 'no';
  if (def.trustGuestRxFilters != null)
    result['@trustGuestRxFilters'] = def.trustGuestRxFilters ? 'yes' : 'no';
  if (def.title != null) result['title'] = def.title;
  if (def.description != null) result['description'] = def.description;
  if (def.bridge != null) {
    const db = def.bridge;
    const rb = {} as any;
    if (db.name != null) rb['@name'] = db.name;
    if (db.spanningTree != null) rb['@stp'] = db.spanningTree ? 'on' : 'off';
    if (db.delay != null) rb['@delay'] = db.delay;
    if (db.macTableManager != null) rb['@macTableManager'] = db.macTableManager;
    if (db.zone != null) rb['@zone'] = db.zone;
    result['bridge'] = rb;
  }
  if (def.mtu != null) result['mtu'] = { '@size': def.mtu };
  if (def.forward?.mode === 'nat') {
    const df = def.forward;
    const rf = { '@mode': 'nat' } as any;
    if (df.natAddressStart != null || df.natAddressEnd != null) {
      const ra = {} as any;
      if (df.natAddressStart != null) ra['@start'] = df.natAddressStart;
      if (df.natAddressEnd != null) ra['@end'] = df.natAddressEnd;
      rf['address'] = ra;
    }
    if (df.natPortStart != null || df.natPortEnd != null) {
      const rp = {} as any;
      if (df.natPortStart != null) rp['@start'] = df.natPortStart;
      if (df.natPortEnd != null) rp['@end'] = df.natPortEnd;
      rf['port'] = rp;
    }
    if (df.ipv6 != null) rf['@ipv6'] = df.ipv6 ? 'yes' : 'no';
    //TODO: Implement forwards here
    result['forward'] = rf;
  }
  if (def.forward?.mode === 'route') {
    const df = def.forward;
    const rf = { '@mode': 'route' } as any;
    if (df.dev != null) rf['@dev'] = df.dev;
    result['forward'] = rf;
  }
  if (def.forward?.mode === 'open') result['forward'] = { '@mode': 'open' };
  if (def.forward?.mode === 'bridge') {
    const df = def.forward;
    const rf = { '@mode': 'bridge' } as any;
    if (df.dev != null) rf['@dev'] = df.dev;
    if (df.interfaces) rf['interface'] = interfacesToXml(df.interfaces);
    result['forward'] = rf;
  }
  if (def.forward?.mode === 'private') {
    const df = def.forward;
    const rf = { '@mode': 'private' } as any;
    if (df.interfaces) rf['interface'] = interfacesToXml(df.interfaces);
    result['forward'] = rf;
  }
  if (def.forward?.mode === 'vepa') {
    const df = def.forward;
    const rf = { '@mode': 'vepa' } as any;
    if (df.interfaces) rf['interface'] = interfacesToXml(df.interfaces);
    result['forward'] = rf;
  }
  if (def.forward?.mode === 'passthrough') {
    const df = def.forward;
    const rf = { '@mode': 'vepa' } as any;
    if (df.interfaces) rf['interface'] = interfacesToXml(df.interfaces);
    if (df.dev) rf['@dev'] = df.dev;
    result['forward'] = rf;
  }
  if (def.forward?.mode === 'hostdev')
    result['forward'] = { '@mode': 'hostdev' };
  if (def.openvswitch) result['virtualport'] = { '@type': 'openvswitch' };
  return result;
}

function interfacesFromXml(mutXmlData: object) {
  if (Array.isArray(mutXmlData)) {
    const result = mutXmlData
      .map((x) => interfaceFromXml(x))
      .filter((x) => x !== null);
    for (let i = mutXmlData.length - 1; i >= 0; i--) {
      if (isEmptyObject(mutXmlData[i])) mutXmlData.splice(i, 1);
    }
    return result as string[];
  }
  if (typeof mutXmlData === 'object') {
    const result = interfaceFromXml(mutXmlData);
    if (result !== null) return [result];
  }
  return [];
}

function interfaceFromXml(mutXmlData: object) {
  if (mutXmlData && '@dev' in mutXmlData) {
    const result = mutXmlData['@dev'] + '';
    delete mutXmlData['@dev'];
    return result;
  }
  return null;
}
function interfacesToXml(ifaces: (string | undefined)[]) {
  const result = ifaces
    .filter((x) => typeof x !== 'undefined')
    .map((iface) => ({ '@dev': iface }));
  return result.length == 0 ? result[0] : result;
}
