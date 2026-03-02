import { lstat } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { forwardProc2Fnc } from '../utils.js';
import base32 from 'hi-base32';
import { readFile } from 'node:fs/promises';

const netPath = '/sys/class/net';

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

  const proc = Bun.spawn(['sudo', 'ovs-vsctl', 'port-to-br', iface], {
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const { stdout } = await forwardProc2Fnc(proc, null, {
    returnFullStdout: true,
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) return null;
  return stdout.trim();
}

export async function listNetworkInterfaces() {
  const result = [
    {
      name: 'lo',
      isPhysical: false,
      hasMaster: false,
      ovsSwitch: null as null | string,
    },
  ];
  const interfaces = await readdir(netPath);
  for (const iface of interfaces) {
    if (iface === 'lo') continue;
    result.push({
      name: iface,
      isPhysical: await networkInterfaceIsPhysical(iface),
      hasMaster: await networkInterfaceHasMaster(iface),
      ovsSwitch: await getNetworkInterfaceOvsBridge(iface),
    });
  }
  return result;
}

export async function createSwitch(bridgeName: string) {
  validateNetworkInterfaceName(bridgeName);

  const proc = Bun.spawn(
    [
      'sudo',
      'ovs-vsctl',
      '--',
      '--may-exist',
      'add-br',
      bridgeName,
      '--',
      'set',
      'bridge',
      bridgeName,
      'stp_enable=true',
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
    ['sudo', 'ovs-vsctl', '--may-exist', 'add-port', bridgeName, iface],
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
      'ovs-vsctl',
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
      'ovs-vsctl',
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
    ['sudo', 'ovs-vsctl', '--if-exists', 'del-port', bridgeName, iface],
    { stderr: 'pipe', stdout: 'pipe' }
  );
  await forwardProc2Fnc(proc);
  await proc.exited;
}

export async function removeSwitch(bridgeName: string) {
  validateNetworkInterfaceName(bridgeName);

  const listProc = Bun.spawn(['sudo', 'ovs-vsctl', 'list-ports', bridgeName], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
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
        ['sudo', 'ovs-vsctl', 'get', 'interface', port, 'options:peer'],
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
          ['sudo', 'ovs-vsctl', 'port-to-br', peerPort],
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
            'ovs-vsctl',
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

  // Now we can finally delte the switch itself.
  const delProc = Bun.spawn(
    ['sudo', 'ovs-vsctl', '--if-exists', 'del-br', bridgeName],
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

export async function createSwitchForInterface(iface: string) {
  validateNetworkInterfaceName(iface);
  const ifaceName = iface + '-port';
  const bridgeName = iface;
  validateNetworkInterfaceName(bridgeName);
  if (!(await networkInterfaceIsPhysical(iface))) {
    throw new Error(
      `Interface ${iface} is not a physical device or already part of a switch.`
    );
  }

  // Collect information about network interface.
  const ipData = await spawnForJson(['ip', '-j', 'addr', 'show', 'dev', iface]);
  if (!ipData || ipData.length === 0) {
    throw new Error(`Interface ${iface} does not exist or returned no data.`);
  }

  const ifaceInfo = ipData[0];
  if (ifaceInfo.link_type !== 'ether') {
    throw new Error(
      `Interface ${iface} is of type '${ifaceInfo.link_type}'. OVS requires 'ether'.`
    );
  }
  const macAddress = ifaceInfo.address ?? '';

  const nwStatus = await spawnForJson([
    'sudo',
    'networkctl',
    'status',
    iface,
    '--json=short',
  ]);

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

  let leaseContent = '';
  try {
    if (nwStatus?.Index) {
      leaseContent = await readFile(
        `/run/systemd/netif/leases/${nwStatus.Index}`,
        'utf-8'
      );
    }
  } catch {}

  const ifaceConfigPath = `/run/systemd/network/00-ignore-${ifaceName}.network`;
  const ifaceLinkPath = `/run/systemd/network/10-rename-${iface}.link`;
  const bridgeConfigPath = `/run/systemd/network/00-ovs-${bridgeName}.network`;

  let interfaceRenamed = false;
  let interfaceDown = false;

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
      // Create .link file to rename eth0 to eth0-port.
    );
    await rootWrite(
      ifaceLinkPath,
      `[Match]
MACAddress=${macAddress}

[Link]
Name=${ifaceName}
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

    // Avoid eth0-port from being renamed back to eth0 by applying
    // the already written link.
    await Bun.spawn(['sudo', 'udevadm', 'control', '--reload']).exited;

    {
      // Rename the interface to ${iface}-port.
      const proc = Bun.spawn(
        ['sudo', 'ip', 'link', 'set', iface, 'name', ifaceName],
        {
          stderr: 'pipe',
        }
      );
      if ((await proc.exited) !== 0) {
        const err = await new Response(proc.stderr).text();
        throw new Error(`Renaming interface failed: ${err}`);
      }
    }
    interfaceRenamed = true;

    // Kills IPv6 entirely on the physical port to prevent routing conflicts
    await Bun.spawn([
      'sudo',
      'sysctl',
      '-w',
      `net.ipv6.conf.${ifaceName}.disable_ipv6=1`,
    ]).exited;

    // Create the OVS topology (Atomic execution)
    // We setup the L2 structure BEFORE we tell networkd to reload
    const ovsProc = Bun.spawn(
      [
        'sudo',
        'ovs-vsctl',
        '--',
        '--may-exist',
        'add-br',
        bridgeName,
        '--',
        'set',
        'bridge',
        bridgeName,
        'stp_enable=true',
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

    if (leaseContent) {
      // Keep the lease alive (even on switch). We should get new leases
      // seemlessly because name of interface changed.
      const indexProc = Bun.spawn(
        ['cat', `/sys/class/net/${bridgeName}/ifindex`],
        { stdout: 'pipe' }
      );
      const newIfIndex = (await new Response(indexProc.stdout).text()).trim();
      await rootWrite(`/run/systemd/netif/leases/${newIfIndex}`, leaseContent);
    }

    // Configure bridge
    // Remove the whole [Link] and [Match] region.
    const bridgeConfig = ifaceConfig
      .replace(
        /\[Match\][\s\S]*?(?=\n\[|$)/gi,
        `[Match]\nName=${bridgeName}\n\n`
      )
      .replace(/\[Link\][\s\S]*?(?=\n\[|$)/gi, '');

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

    console.log(
      `Successfully migrated ${iface} to ${bridgeName} via systemd-networkd.`
    );
  } catch (error) {
    console.log('Migration failed. Rolling back volatile network configs...');

    await rootUnlink(ifaceConfigPath).catch(() => {});
    await rootUnlink(ifaceLinkPath).catch(() => {});
    await rootUnlink(bridgeConfigPath).catch(() => {});

    await Bun.spawn(['sudo', 'udevadm', 'control', '--reload']).exited;

    await Bun.spawn(['sudo', 'ovs-vsctl', '--if-exists', 'del-br', bridgeName])
      .exited;

    if (interfaceRenamed) {
      await Bun.spawn(['sudo', 'ip', 'link', 'set', ifaceName, 'name', iface])
        .exited;
    }
    if (interfaceDown) {
      await Bun.spawn(['sudo', 'ip', 'link', 'set', iface, 'up']).exited;
    }

    // Reload networkctl to restore original routing
    await Bun.spawn(['sudo', 'networkctl', 'reload']).exited;

    throw error;
  }
}
