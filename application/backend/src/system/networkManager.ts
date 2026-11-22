import { lstat } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { forwardProc2Fnc } from '../utils.js';
import base32 from 'hi-base32';
import { readFile } from 'node:fs/promises';
import { stat } from 'node:fs/promises';
import z from 'zod';

const netPath = '/sys/class/net';
const ovsVsctlTimeout = 5; // in seconds

function isValidNetworkInterfaceName(iface: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,15}$/.test(iface);
}

function validateNetworkInterfaceName(iface: string) {
  if (!isValidNetworkInterfaceName(iface))
    throw new Error(`Forbidden network interface name: "${iface}"`);
}

export async function networkInterfaceIsPhysical(iface: string) {
  validateNetworkInterfaceName(iface);
  const devicePath = join(netPath, iface, 'device');
  try {
    const stats = await lstat(devicePath);
    return stats.isSymbolicLink();
  } catch {
    // If 'device' doesn't exist, it's a virtual interface (bridge, tun, veth, etc.)
    // We silently ignore these as they are not physical targets for OVS
  }
  return false;
}

export async function networkInterfaceHasMaster(iface: string) {
  validateNetworkInterfaceName(iface);
  const masterPath = join(netPath, iface, 'master');
  try {
    const stats = await lstat(masterPath);
    return stats.isSymbolicLink();
  } catch {
    // Path does note exist. It is no standard Linux master.
  }
  return false;
}

export async function getNetworkInterfaceOvsBridge(iface: string) {
  validateNetworkInterfaceName(iface);

  const proc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      'port-to-br',
      iface,
    ],
    {
      stderr: 'pipe',
      stdout: 'pipe',
    }
  );
  const { stdout } = await forwardProc2Fnc(proc, null, {
    returnFullStdout: true,
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) return null;
  return stdout.trim();
}

export async function getInterfaceState(iface: string) {
  try {
    const state = await readFile(
      join('/sys/class/net', iface, 'operstate'),
      'utf-8'
    );
    const trimmed = state.trim().toLowerCase();
    if (trimmed === 'up' || trimmed === 'unknown') return 'up';
    return 'down';
  } catch {
    return 'unknown';
  }
}

export const zNetworkInterfaceInfo = z.object({
  name: z.string(),
  isPhysical: z.boolean(),
  hasMaster: z.boolean(),
  ovsSwitch: z.string().nullable(),
  power: z.enum(['up', 'down', 'unknown']),
  delete: z.string().nullable().optional(),
});
type NetworkInterfaceInfo = z.infer<typeof zNetworkInterfaceInfo>;

export async function listNetworkInterfaces() {
  const result = [] as NetworkInterfaceInfo[];
  const interfaces = await readdir(netPath);
  for (const iface of interfaces) {
    if (iface === 'lo') continue;
    const x: NetworkInterfaceInfo = {
      name: iface,
      isPhysical: await networkInterfaceIsPhysical(iface),
      hasMaster: await networkInterfaceHasMaster(iface),
      ovsSwitch: await getNetworkInterfaceOvsBridge(iface),
      power: await getInterfaceState(iface),
    };
    const del = getSwitchDeleteTime(iface);
    if (del) x.delete = del.toISOString();
    result.push(x);
  }
  return result;
}

export async function createSwitch(bridgeName: string) {
  validateNetworkInterfaceName(bridgeName);

  // A new switch starts without a port for the host (see switchPorts.ts),
  // an existing one is left as it is.
  const exists =
    (await Bun.spawn(
      [
        'sudo',
        '/usr/bin/ovs-vsctl',
        `--timeout=${ovsVsctlTimeout}`,
        'br-exists',
        bridgeName,
      ],
      { stdout: 'ignore', stderr: 'ignore' }
    ).exited) === 0;
  const proc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--',
      '--may-exist',
      'add-br',
      bridgeName,
      ...(exists
        ? []
        : [
            '--',
            'set',
            'bridge',
            bridgeName,
            'external_ids:hyparvisor-host=removed',
          ]),
    ],
    {
      stderr: 'pipe',
      stdout: 'pipe',
    }
  );
  await forwardProc2Fnc(proc);
  await proc.exited;
}

export async function addInterfaceToSwitch(iface: string, bridgeName: string) {
  validateNetworkInterfaceName(bridgeName);
  validateNetworkInterfaceName(iface);
  const proc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--may-exist',
      'add-port',
      bridgeName,
      iface,
    ],
    {
      stderr: 'pipe',
      stdout: 'pipe',
    }
  );
  await forwardProc2Fnc(proc);
  await proc.exited;
}

function generateBridgeHash(a: string, b: string) {
  const input = [a, b].sort().join('-');
  const hashNumber = Bun.hash(input);
  const buffer = new Uint8Array(8);
  new DataView(buffer.buffer).setBigUint64(0, BigInt(hashNumber));
  const encoded = base32.encode(buffer).replace(/=/g, '');
  const result = encoded.substring(0, Math.min(12, encoded.length));
  return result.toLowerCase();
}

export async function connectSwitches(bridgeA: string, bridgeB: string) {
  validateNetworkInterfaceName(bridgeA);
  validateNetworkInterfaceName(bridgeB);
  if (bridgeA === bridgeB)
    throw new Error(`Cannot connect a switch (${bridgeA}) to itself.`);

  const bridgeHash = generateBridgeHash(bridgeA, bridgeB);
  const portAtoB = `pa-${bridgeHash}`;
  const portBtoA = `pb-${bridgeHash}`;

  const proc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--',
      '--may-exist',
      'add-port',
      bridgeA,
      portAtoB,
      '--',
      'set',
      'interface',
      portAtoB,
      'type=patch',
      `options:peer=${portBtoA}`,
      '--',
      '--may-exist',
      'add-port',
      bridgeB,
      portBtoA,
      '--',
      'set',
      'interface',
      portBtoA,
      'type=patch',
      `options:peer=${portAtoB}`,
    ],
    {
      stderr: 'pipe',
      stdout: 'pipe',
    }
  );
  await forwardProc2Fnc(proc);
  await proc.exited;
}

export async function disconnectSwitches(bridgeA: string, bridgeB: string) {
  validateNetworkInterfaceName(bridgeA);
  validateNetworkInterfaceName(bridgeB);
  const bridgeHash = generateBridgeHash(bridgeA, bridgeB);
  const portAtoB = `pa-${bridgeHash}`;
  const portBtoA = `pb-${bridgeHash}`;
  const proc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--',
      '--if-exists',
      'del-port',
      bridgeA,
      portAtoB,
      '--',
      '--if-exists',
      'del-port',
      bridgeB,
      portBtoA,
    ],
    { stderr: 'pipe', stdout: 'pipe' }
  );
  await forwardProc2Fnc(proc);
  await proc.exited;
}

export async function removeInterfaceFromSwitch(
  iface: string,
  bridgeName: string
) {
  validateNetworkInterfaceName(iface);
  validateNetworkInterfaceName(bridgeName);
  const proc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--if-exists',
      'del-port',
      bridgeName,
      iface,
    ],
    { stderr: 'pipe', stdout: 'pipe' }
  );
  await forwardProc2Fnc(proc);
  await proc.exited;
}

export async function removeSwitch(bridgeName: string) {
  validateNetworkInterfaceName(bridgeName);

  try {
    const listProc = Bun.spawn(
      [
        'sudo',
        '/usr/bin/ovs-vsctl',
        `--timeout=${ovsVsctlTimeout}`,
        'list-ports',
        bridgeName,
      ],
      {
        stdout: 'pipe',
        stderr: 'pipe',
      }
    );
    const { stdout: output } = await forwardProc2Fnc(listProc, null, {
      returnFullStdout: true,
    });

    const ports = output
      .split('\n')
      .map((p) => p.trim())
      .filter((p) => p.length > 0)
      .filter((x) => x.startsWith('pa-') || x.startsWith('pb-'));

    for (const port of ports) {
      try {
        // find the peer port our switch is connected to.
        const peerProc = Bun.spawn(
          [
            'sudo',
            '/usr/bin/ovs-vsctl',
            `--timeout=${ovsVsctlTimeout}`,
            'get',
            'interface',
            port,
            'options:peer',
          ],
          { stdout: 'pipe', stderr: 'pipe' }
        );
        let peerPort = '';
        {
          const { stdout } = await forwardProc2Fnc(peerProc, null, {
            returnFullStdout: true,
          });
          peerPort = stdout.trim().replace(/"/g, '');
        }
        if (peerPort) {
          // find the switch connected to the peer port.
          const partnerBridgeProc = Bun.spawn(
            [
              'sudo',
              '/usr/bin/ovs-vsctl',
              `--timeout=${ovsVsctlTimeout}`,
              'port-to-br',
              peerPort,
            ],
            { stdout: 'pipe', stderr: 'pipe' }
          );
          let partnerBridge = '';
          {
            const { stdout } = await forwardProc2Fnc(partnerBridgeProc, null, {
              returnFullStdout: true,
            });
            partnerBridge = stdout.trim();
          }

          if (partnerBridge) {
            console.log(
              `Cleaning up patch link: ${bridgeName}:${port} <-> ${partnerBridge}:${peerPort}`
            );
            // Delete the port on the partner switch
            await Bun.spawn([
              'sudo',
              '/usr/bin/ovs-vsctl',
              `--timeout=${ovsVsctlTimeout}`,
              '--if-exists',
              'del-port',
              partnerBridge,
              peerPort,
            ]).exited;
          }
        }
      } catch (ex) {
        console.error(
          `Failed to clean up peer link for port ${port} on bridge ${bridgeName}:`,
          ex
        );
      }
    }
  } catch (ex) {
    console.error(ex);
  }

  // Now we can finally delte the switch itself.
  const delProc = Bun.spawn(
    [
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--if-exists',
      'del-br',
      bridgeName,
    ],
    { stderr: 'pipe', stdout: 'pipe' }
  );
  await forwardProc2Fnc(delProc);
  await delProc.exited;
}

async function spawnForJson(cmds: string[]) {
  const proc = Bun.spawn(cmds, { stdout: 'pipe' });
  try {
    return (await new Response(proc.stdout).json()) as any;
  } catch {
    return null;
  }
}

async function rootWrite(filePath: string, content: string) {
  const proc = Bun.spawn(['sudo', 'tee', filePath], {
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: 'pipe',
  });
  proc.stdin.write(content);
  proc.stdin.flush();
  proc.stdin.end();
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    const err = await new Response(proc.stderr).text();
    throw new Error(`Failed to write file '${filePath}': ${err}`);
  }
}

async function rootUnlink(filePath: string) {
  await Bun.spawn(['sudo', 'rm', '-f', filePath]).exited;
}
function bridgeNameForIface(iface: string) {
  return 'br-' + iface;
}

type NetworkConfigDirKind = 'temporary' | 'persistent';
function getNetworkConfigDir(kind: NetworkConfigDirKind) {
  if (kind === 'temporary') return '/run/systemd/network';
  return '/etc/systemd/network';
}
type NetworkConfigKind =
  | 'temporary-ovs'
  | 'persistent-ovs'
  | 'persistent-hyparvisor';
function getNetworkConfigPath(iface: string, kind: NetworkConfigKind) {
  const dirKind = kind === 'temporary-ovs' ? 'temporary' : 'persistent';
  const dir = getNetworkConfigDir(dirKind);
  const prefix = kind === 'persistent-hyparvisor' ? '99-hyparvisor' : '00-ovs';
  return `${dir}/${prefix}-${iface}.network`;
}
function getNetworkPaths(iface: string, kind: NetworkConfigDirKind) {
  const ifaceName = iface;
  const bridgeName = bridgeNameForIface(iface);
  // Used to disable IP assignments for the physical interface.
  const ifaceConfigPath = getNetworkConfigPath(ifaceName, `${kind}-ovs`);
  // Used to configure the OVS bridge.
  const bridgeConfigPath = getNetworkConfigPath(bridgeName, `${kind}-ovs`);
  return { ifaceConfigPath, bridgeConfigPath };
}
function getTemporaryNetworkPaths(iface: string) {
  return getNetworkPaths(iface, 'temporary');
}
function getPeristentNetworkPaths(iface: string) {
  return getNetworkPaths(iface, 'persistent');
}

type CreateSwitchForInterfaceCb = (
  iface: string,
  action:
    | 'creating'
    | 'created'
    | 'reverting'
    | 'reverted'
    | 'persisting'
    | 'persisted'
    | 'interrupted'
    | 'failing'
    | 'failed'
) => void;
type RemoveSwitchForInterfaceCb = (
  iface: string,
  action: 'removing' | 'removed' | 'failed'
) => void;
const switchForInterfaceWatchdogs = {} as Record<
  string,
  {
    timeout: NodeJS.Timeout;
    cb?: CreateSwitchForInterfaceCb;
    persist: () => Promise<void>;
    deleteTime: Date;
  }
>;
function getSwitchDeleteTime(iface: string) {
  if (!(iface in switchForInterfaceWatchdogs)) return null;
  return switchForInterfaceWatchdogs[iface].deleteTime;
}
export async function createSwitchForInterface(
  iface: string,
  cb?: CreateSwitchForInterfaceCb
) {
  validateNetworkInterfaceName(iface);
  const ifaceName = iface;
  const bridgeName = bridgeNameForIface(iface);

  console.log(`Creating switch "${bridgeName}" for interface "${ifaceName}"`);

  validateNetworkInterfaceName(bridgeName);
  if (!(await networkInterfaceIsPhysical(iface))) {
    const msg = `Interface ${iface} is not a physical device or already part of a switch.`;
    console.error(msg);
    throw new Error(msg);
  }

  // Collect information about network interface.
  const ipData = await spawnForJson(['ip', '-j', 'addr', 'show', 'dev', iface]);
  if (!ipData || ipData.length === 0) {
    const msg = `Interface ${iface} does not exist or returned no data.`;
    console.error(msg);
    throw new Error(msg);
  }

  const ifaceInfo = ipData[0];
  if (ifaceInfo.link_type !== 'ether') {
    const msg = `Interface ${iface} is of type '${ifaceInfo.link_type}'. OVS requires 'ether'.`;
    console.error(msg);
    throw new Error(msg);
  }
  const macAddress = ifaceInfo.address ?? '';

  const nwStatus = await spawnForJson([
    'sudo',
    'networkctl',
    'status',
    iface,
    '--json=short',
  ]);

  const dhcp4GivenIp =
    nwStatus.Addresses?.filter(
      (a: any) => a.ConfigSource === 'dhcp4'
    )?.[0]?.Address?.join('.') ?? '';

  let nwFile = '';
  {
    const data = nwStatus?.NetworkFile;
    if (typeof data === 'string') nwFile = data;
    if (nwFile && typeof nwFile === 'object' && 'Path' in nwFile)
      nwFile = data.Path + '';
  }
  if (!nwFile) {
    throw new Error(`Could not determine active network profile for ${iface}`);
  }

  const { ifaceConfigPath, bridgeConfigPath } = getTemporaryNetworkPaths(iface);

  let interfaceDown = false;
  // let ipv6Disabled = false;

  try {
    cb?.(iface, 'creating');
  } catch (err) {
    console.error('Error in callback: ', err);
  }
  try {
    const ifaceConfig = await readFile(nwFile, 'utf-8');

    // Configure network interface.
    const linkMatches = ifaceConfig.match(/\[Link\][\s\S]*?(?=\n\[|$)/gi);
    const originalLinkSection = linkMatches
      ? linkMatches.join('\n\n')
      : '[Link]';
    await rootWrite(
      ifaceConfigPath,
      `[Match]
Name=${ifaceName}

${originalLinkSection}
ActivationPolicy=up

[Network]
DHCP=no
IPv6AcceptRA=no
LinkLocalAddressing=no
`
    );

    // Temporarily disable bridge too.
    await rootWrite(
      bridgeConfigPath,
      `[Match]
Name=${bridgeName}

[Network]
DHCP=no
IPv6AcceptRA=no`
    );

    {
      // Shut down interface.
      const proc = Bun.spawn(['sudo', 'ip', 'link', 'set', iface, 'down'], {
        stderr: 'pipe',
      });
      if ((await proc.exited) !== 0) {
        const err = await new Response(proc.stderr).text();
        throw new Error(`Shutting down interface failed: ${err}`);
      }
    }
    interfaceDown = true;

    {
      const proc = Bun.spawn(['sudo', 'ip', 'addr', 'flush', 'dev', iface], {
        stderr: 'pipe',
      });
      if ((await proc.exited) !== 0)
        throw new Error(
          `IP flush failed: ${await new Response(proc.stderr).text()}`
        );
    }

    {
      const proc = Bun.spawn(['sudo', 'networkctl', 'reload'], {
        stderr: 'pipe',
      });
      if ((await proc.exited) !== 0) {
        const err = await new Response(proc.stderr).text();
        throw new Error(
          `First networkctl reload failed! Server might be offline. Error: ${err}`
        );
      }
    }

    // Create the OVS topology (Atomic execution)
    // We setup the L2 structure BEFORE we tell networkd to reload
    const ovsProc = Bun.spawn(
      [
        'sudo',
        '/usr/bin/ovs-vsctl',
        `--timeout=${ovsVsctlTimeout}`,
        '--',
        '--may-exist',
        'add-br',
        bridgeName,
        '--',
        'set',
        'bridge',
        bridgeName,
        `other-config:hwaddr=${macAddress}`,
        '--',
        '--may-exist',
        'add-port',
        bridgeName,
        ifaceName,
      ],
      { stderr: 'pipe' }
    );
    if ((await ovsProc.exited) !== 0) {
      const err = await new Response(ovsProc.stderr).text();
      throw new Error(`OVS configuration failed: ${err}`);
    }

    // Configure bridge
    // Remove the whole [Link] and [Match] region.
    let bridgeConfig = ifaceConfig
      .replace(
        /\[Match\][\s\S]*?(?=\n\[|$)/gi,
        `[Match]\nName=${bridgeName}\n\n`
      )
      .replace(/\[Link\][\s\S]*?(?=\n\[|$)/gi, '');

    const bridgeConfigWithoutRequestIP = bridgeConfig;
    if (dhcp4GivenIp) {
      if (bridgeConfig.includes('[DHCPv4]'))
        bridgeConfig = bridgeConfig.replace(
          '[DHCPv4]',
          `[DHCPv4]\nRequestIP=${dhcp4GivenIp}`
        );
      else bridgeConfig += `\n[DHCPv4]\nRequestIP=${dhcp4GivenIp}\n`;
    }

    await rootWrite(bridgeConfigPath, bridgeConfig);

    const reloadProc = Bun.spawn(['sudo', 'networkctl', 'reload'], {
      stderr: 'pipe',
    });
    if ((await reloadProc.exited) !== 0) {
      const err = await new Response(reloadProc.stderr).text();
      throw new Error(
        `Final networkctl reload failed! Server might be offline. Error: ${err}`
      );
    }

    // No startup of ifaceName. networkctl does it because of ActivationPolicy=up

    try {
      cb?.(iface, 'created');
    } catch (err) {
      console.error('Error in callback: ', err);
    }
    console.log(
      `Successfully migrated ${iface} to ${bridgeName} via systemd-networkd.`
    );

    // Watchdog
    if (iface in switchForInterfaceWatchdogs) {
      switchForInterfaceWatchdogs[iface].cb?.(iface, 'interrupted');
      clearTimeout(switchForInterfaceWatchdogs[iface].timeout);
    }
    const secondsToDelete = 10 * 60 * 1000;
    switchForInterfaceWatchdogs[iface] = {
      timeout: setTimeout(async () => {
        try {
          cb?.(iface, 'reverting');
        } catch (err) {
          console.error('Error in callback: ', err);
        }
        await rollbackSwitchForInterface(iface).catch(() => {});
        try {
          cb?.(iface, 'reverted');
        } catch (err) {
          console.error('Error in callback: ', err);
        }
        delete switchForInterfaceWatchdogs[iface];
      }, secondsToDelete),
      cb,
      persist: async () => {
        const {
          ifaceConfigPath: etcIfaceConfigPath,
          bridgeConfigPath: etcBridgeConfigPath,
        } = getPeristentNetworkPaths(iface);

        const secureInstall = async (
          source: string,
          dest: string,
          sourceIsContent?: boolean
        ) => {
          if (sourceIsContent) {
            await rootWrite(dest, source);
          } else {
            // Copy file (preserves original in /run just in case it fails midway)
            const cpProc = Bun.spawn(['sudo', 'cp', source, dest], {
              stderr: 'pipe',
            });
            if ((await cpProc.exited) !== 0) {
              throw new Error(
                `Copy failed: ${await new Response(cpProc.stderr).text()}`
              );
            }
          }

          // Enforce strict root ownership (prevents privilege escalation)
          const chownProc = Bun.spawn(['sudo', 'chown', 'root:root', dest], {
            stderr: 'pipe',
          });
          if ((await chownProc.exited) !== 0) {
            throw new Error(
              `Chown failed: ${await new Response(chownProc.stderr).text()}`
            );
          }

          // Enforce strict permissions (644) so only root can modify
          const chmodProc = Bun.spawn(['sudo', 'chmod', '644', dest], {
            stderr: 'pipe',
          });
          if ((await chmodProc.exited) !== 0) {
            throw new Error(
              `Chmod failed: ${await new Response(chmodProc.stderr).text()}`
            );
          }
        };

        try {
          // Safely move all three configs to permanent storage
          await secureInstall(ifaceConfigPath, etcIfaceConfigPath);
          await secureInstall(
            bridgeConfigWithoutRequestIP,
            etcBridgeConfigPath,
            true
          );

          // Clean up the volatile /run directory
          await rootUnlink(ifaceConfigPath).catch(() => {});
          await rootUnlink(bridgeConfigPath).catch(() => {});

          console.log(
            'Network configurations successfully persisted to /etc/systemd/network/'
          );
        } catch (err) {
          await rollbackSwitchForInterface(iface);
          throw err;
        }
      },
      deleteTime: new Date(Date.now() + secondsToDelete * 1000),
    };
  } catch (error) {
    console.log('Migration failed. Rolling back volatile network configs...');

    try {
      cb?.(iface, 'failing');
    } catch (err) {
      console.error('Error in callback: ', err);
    }
    await rollbackSwitchForInterface(iface, {
      doNotPutBackUp: !interfaceDown,
    });
    try {
      cb?.(iface, 'failed');
    } catch (err) {
      console.error('Error in callback: ', err);
    }
    throw error;
  }
}

export async function rollbackSwitchForInterface(
  iface: string,
  options?: { doNotPutBackUp: boolean }
) {
  validateNetworkInterfaceName(iface);
  const bridgeName = bridgeNameForIface(iface);
  validateNetworkInterfaceName(bridgeName);

  const { ifaceConfigPath, bridgeConfigPath } = getTemporaryNetworkPaths(iface);

  await rootUnlink(ifaceConfigPath).catch(() => {});
  await rootUnlink(bridgeConfigPath).catch(() => {});

  //deleteBridge(bridgeName);
  await removeSwitch(bridgeName);

  if (!options?.doNotPutBackUp)
    try {
      await Bun.spawn(['sudo', 'ip', 'link', 'set', iface, 'up']).exited;
    } catch {}

  // Reload networkctl to restore original routing
  await Bun.spawn(['sudo', 'networkctl', 'reload']).exited;
}

export async function persistSwitchForInterface(iface: string) {
  const data = switchForInterfaceWatchdogs[iface];
  if (!data) return;
  clearTimeout(data.timeout);
  data.cb?.(iface, 'persisting');
  await data.persist();
  data.cb?.(iface, 'persisted');
  delete switchForInterfaceWatchdogs[iface];
}

export async function removeSwitchForInterface(
  iface: string,
  cb?: RemoveSwitchForInterfaceCb
) {
  validateNetworkInterfaceName(iface);
  const bridgeName = bridgeNameForIface(iface);
  validateNetworkInterfaceName(bridgeName);

  console.log(`Removing switch "${bridgeName}" for interface "${iface}"`);

  if (await networkInterfaceIsPhysical(iface)) {
    const msg = `Interface ${iface} is not part of a switch. Nothing to remove.`;
    console.error(msg);
    throw new Error(msg);
  }

  try {
    cb?.(iface, 'removing');
  } catch (err) {
    console.error('Error in callback: ', err);
  }

  // Stop watchdog
  if (iface in switchForInterfaceWatchdogs) {
    switchForInterfaceWatchdogs[iface].cb?.(iface, 'interrupted');
    clearTimeout(switchForInterfaceWatchdogs[iface].timeout);
    delete switchForInterfaceWatchdogs[iface];
  }

  try {
    // Remove persistant configuration files from /etc/systemd/network/
    const {
      ifaceConfigPath: etcIfaceConfigPath,
      bridgeConfigPath: etcBridgeConfigPath,
    } = getPeristentNetworkPaths(iface);

    // Remove temporary configuration files from /run/systemd/network/
    const { ifaceConfigPath, bridgeConfigPath } =
      getTemporaryNetworkPaths(iface);

    await rootUnlink(etcIfaceConfigPath).catch(() => {});
    await rootUnlink(etcBridgeConfigPath).catch(() => {});
    await rootUnlink(ifaceConfigPath).catch(() => {});
    await rootUnlink(bridgeConfigPath).catch(() => {});

    const bridgeHasBeenUp = (await getInterfaceState(bridgeName)) === 'up';
    // Shut down bridge interface
    if (bridgeHasBeenUp) {
      const proc = Bun.spawn(
        ['sudo', 'ip', 'link', 'set', bridgeName, 'down'],
        { stderr: 'pipe' }
      );
      if ((await proc.exited) !== 0) {
        const err = await new Response(proc.stderr).text();
        throw new Error(`Shutting down bridge interface failed: ${err}`);
      }
    }
    await removeSwitch(bridgeName);


    // Reload networkctl to restore original configuration
    {
      const reloadProc = Bun.spawn(['sudo', 'networkctl', 'reload'], {
        stderr: 'pipe',
      });
      if ((await reloadProc.exited) !== 0) {
        const err = await new Response(reloadProc.stderr).text();
        throw new Error(
          `networkctl reload failed! Server might be offline. Error: ${err}`
        );
      }
    }

    // Explicitly reconfigure the physical interface to trigger its original state
    // We don't throw here because we don't want the whole removal to "fail" if
    // reconfigure takes too long or has a minor warning.
    {
      const proc = await Bun.spawn(
        ['sudo', 'networkctl', 'reconfigure', iface],
        {
          stderr: 'pipe',
        }
      );
      if ((await proc.exited) !== 0) {
        const err = await new Response(proc.stderr).text();
        console.warn(`Reconfiguring interface "${iface}" failed: ${err}`);
      }
    }

    console.log(
      `Successfully removed switch "${bridgeName}" and restored interface "${iface}".`
    );

    try {
      cb?.(iface, 'removed');
    } catch (err) {
      console.error('Error in callback: ', err);
    }
  } catch (error) {
    console.error('Removal failed:', error);

    try {
      cb?.(iface, 'failed');
    } catch (err) {
      console.error('Error in callback: ', err);
    }

    throw error;
  }
}

type VirtualSwitch = {
  name: string;
  ports: {
    name: string;
    interfaces: {
      name: string;
      type: string;
      peer?: string;
    }[];
  }[];
};
export async function listSwitches() {
  try {
    const proc = Bun.spawn([
      'sudo',
      '/usr/bin/ovs-vsctl',
      `--timeout=${ovsVsctlTimeout}`,
      '--format=json',
      'list',
      'Bridge',
    ]);
    const rawRes = await new Response(proc.stdout).text();
    if (!rawRes.trim()) return [];

    const parsed = JSON.parse(rawRes);
    const data = parsed.data;
    const headings = parsed.headings as string[];

    const nameIdx = headings.indexOf('name');
    const portsIdx = headings.indexOf('ports');

    const switches: VirtualSwitch[] = [];

    for (const row of data) {
      const bridgeName = row[nameIdx];
      // OVS represents UUIDs and sets in a special [type, value] format

      const portIds = Array.isArray(row[portsIdx]) ? row[portsIdx][1] : [];

      const ports = await Promise.all(
        (Array.isArray(portIds) ? portIds : [portIds]).map(
          async (portUuid: [string, string] | string) => {
            if (Array.isArray(portUuid))
              return await getPortDetails(portUuid[1]);
            return await getPortDetails(portUuid);
          }
        )
      );
      switches.push({
        name: bridgeName,
        ports: ports.filter((p) => p !== null) as any,
      });
    }

    return switches;
  } catch (error) {
    console.error('[NetworkManager] Failed to list switches:', error);
    throw new Error('Could not fetch OVS topology ' + error);
  }
}
async function getPortDetails(uuid: string) {
  const proc = Bun.spawn([
    'sudo',
    '/usr/bin/ovs-vsctl',
    `--timeout=${ovsVsctlTimeout}`,
    '--format=json',
    'list',
    'Port',
    uuid,
  ]);

  const rawRes = await new Response(proc.stdout).text();
  if (rawRes.trim() === '') return { name: uuid + '', interfaces: [] };
  const output = JSON.parse(rawRes);

  const data = output.data[0];
  const headings = output.headings;

  const name = data[headings.indexOf('name')];
  const ifaceIds = data[headings.indexOf('interfaces')][1];

  const interfaces = await Promise.all(
    (Array.isArray(ifaceIds) ? ifaceIds : [ifaceIds]).map(
      async (ifaceUuid: string) => {
        return await getInterfaceDetails(ifaceUuid);
      }
    )
  );
  return { name, interfaces };
}

async function getInterfaceDetails(uuid: string) {
  const proc = Bun.spawn([
    'sudo',
    '/usr/bin/ovs-vsctl',
    `--timeout=${ovsVsctlTimeout}`,
    '--format=json',
    'list',
    'Interface',
    uuid,
  ]);

  const output = JSON.parse(await new Response(proc.stdout).text());
  const data = output.data[0];
  const headings = output.headings;

  const name = data[headings.indexOf('name')];
  const type = data[headings.indexOf('type')];
  const options = data[headings.indexOf('options')][1];

  // Find peer if it's a patch port
  let peer: string | undefined = undefined;
  if (type === 'patch') {
    const peerOption = options.find((opt: any) => opt[0] === 'peer');
    if (peerOption) peer = peerOption[1];
  }

  return { name, type, peer };
}

export async function isRebootRequired() {
  try {
    const proc = Bun.spawn(['uname', '-r'], { stdout: 'pipe' });
    const runningKernel = (await new Response(proc.stdout).text()).trim();
    const moduleDir = `/usr/lib/modules/${runningKernel}`;
    try {
      await stat(`/usr/lib/modules/${runningKernel}`);
    } catch (err: any) {
      if (err.code === 'ENOENT') return true;
      throw err;
    }

    const pacmanProc = Bun.spawn(['sudo', 'pacman', '-Qo', moduleDir], {
      stdout: 'ignore',
      stderr: 'ignore',
    });
    const exitCode = await pacmanProc.exited;
    return exitCode !== 0;
  } catch (error) {
    return false;
  }
}

async function getActiveNetworkConfigFile(iface: string) {
  try {
    const proc = Bun.spawn(['networkctl', 'status', iface]);
    const output = await new Response(proc.stdout).text();
    const match = output.match(/Network File: (.*\.network)/);
    if (match && match[1]) {
      return match[1].trim();
    }
    return null;
  } catch (error) {
    console.error(
      `[NetworkManager] Could not determine config file for ${iface}:`,
      error
    );
    return null;
  }
}

export async function setInterfacePower(iface: string, power: 'up' | 'down') {
  validateNetworkInterfaceName(iface);

  // CAUTION: Our sudoers file allows only changing 00-ovs or 99-hyparvisor
  // network configurations! Update sudoers file accordingly if you want
  // to use this method for other interfaces too.

  const activeConfigPath = await getActiveNetworkConfigFile(iface);
  let fileChanged = false;
  if (activeConfigPath) {
    const policyRegex = /^[ \t]*ActivationPolicy=(up|down)[ \t]*$/im;
    try {
      const originalContent = await readFile(activeConfigPath, 'utf-8');

      let newContent = originalContent;
      const match = originalContent.match(policyRegex);
      if (match) {
        const currentVal = match[1].toLowerCase();
        if (currentVal !== power)
          newContent = newContent.replace(
            policyRegex,
            `ActivationPolicy=${power}`
          );
      } else {
        // ActivationPolicy not found.
        newContent = newContent.includes('[Link]')
          ? newContent.replace('[Link]', `[Link]\nActivationPolicy=${power}`)
          : newContent.trimEnd() + `\n[Link]\nActivationPolicy=${power}\n`;
      }
      if (newContent !== originalContent) {
        await rootWrite(activeConfigPath, newContent);
        fileChanged = true;
      }
    } catch {}
  } else {
    await rootWrite(
      getNetworkConfigPath(iface, 'persistent-hyparvisor'),
      `[Match]\nName=${iface}\n\n[Link]\nActivationPolicy=${power}\n`
    );
    fileChanged = true;
  }
  await Bun.spawn(['sudo', 'ip', 'link', 'set', iface, power]).exited;
  if (fileChanged) {
    await Bun.spawn(['sudo', 'networkctl', 'reload']).exited;

    console.log(
      `[NetworkManager] Power state for ${iface} set to ${power} (configs updated).`
    );
    return true;
  }
  return false;
}
