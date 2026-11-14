import StandardLayout from '@/components/layout/standard-layout';
import MaterialProgress from '@/components/material-progress';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';
import { Switch as ToggleSwitch } from '@/components/shadcn/ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/shadcn/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/shadcn/ui/tooltip';
import { useAsyncEffect } from '@/lib/react-utils';
import { Network } from '@/models';
import { client } from '@/trpc-client';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ArrowLeftRightIcon,
  ArrowRightLeftIcon,
  ChevronsLeftRightEllipsisIcon,
  EthernetPortIcon,
  LinkIcon,
  NetworkIcon,
  PackageCheckIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  PowerIcon,
  PowerOffIcon,
  SquareIcon,
  Trash2Icon,
  UnplugIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

type Interface = Awaited<
  ReturnType<typeof client.system.listInterfaces.query>
>[0];

type Switch = {
  name: string;
  alias?: string | null;
  ports: string[];
  interface: Interface | null;
  power: 'up' | 'down' | 'unknown';
};

export function Networks() {
  const [networkctlAvailable, setNetworkctlAvailable] = useState(true);
  const [ovsAvailable, setOvsAvailable] = useState(true);
  const [interfaces, setInterfaces] = useState(
    [] as (Interface & { ignore?: boolean })[]
  );
  const [switches, setSwitches] = useState<Switch[]>([]);
  const [now, setNow] = useState(new Date());

  const [networks, setNetworks] = useState<Network[]>([]);
  useAsyncEffect(async () => {
    const interval = setInterval(() => {
      setNow(new Date());
    }, 1000);
    {
      // Check for networkctl.
      const available = await client.system.isCommandAvailable.query({
        command: 'networkctl',
      });
      if (available !== null) setNetworkctlAvailable(available);
    }
    {
      // Check for ovs-vsctl.
      const available = await client.system.isCommandAvailable.query({
        command: '/usr/bin/ovs-vsctl',
      });
      if (available !== null) setOvsAvailable(available);
    }
    setNetworks(await client.vm.getNetworks.query());

    await refreshSwitchesAndInterfaces();

    return () => clearInterval(interval);
  }, []);
  useAsyncEffect(async () => {
    // Look for interfaces that are going to be deleted and try to approve them
    // automatically.
    if (interfaces.some((i) => i.ignore)) return; // We are in a temporary state. Do not modify now.
    let modification = false;
    for (const iface of interfaces) {
      if (!iface.delete) continue;
      try {
        client.system.persistSwitchForInterface.mutate({
          iface: iface.name,
        });
        modification = true;
      } catch (e) {
        console.warn(`Could not confirm interface "${iface.name}.`, e);
      }
    }
    // If some modifications happened reload everything. This could lead to a
    // loop but since at least one modification succeeded the number of
    // interfaces with a delete date at least decreased.
    // Exit: number of interfaces to delete is 0 or no more interfaces are
    // deletable.
    if (modification) setInterfaces(await client.system.listInterfaces.query());
  }, [interfaces]);
  return (
    <StandardLayout>
      <h2 className="text-xl">Virtual Switches</h2>
      <div className="mb-10 bsolute top-24 flex gap-4 flex-row-reverse">
        <Button
          variant="secondary"
          onClick={async () => {
            await client.system.createSwitch.mutate({
              bridgeName: getNextVSwitchName(),
            });
            await refreshSwitchesAndInterfaces();
          }}
        >
          <PlusIcon className="mr-2 h-4 w-4" />
          <span>Add Virtual Switch</span>
        </Button>
      </div>

      {!networkctlAvailable && (
        <Alert variant="destructive" className="mb-12">
          <AlertCircleIcon className="pr-2" />
          <AlertTitle>Systemd-Networkd required!</AlertTitle>
          <AlertDescription>
            Could not find 'networkctl' command on the server! Hyparvisor uses
            networkctl to apply network changes.
          </AlertDescription>
        </Alert>
      )}

      {!ovsAvailable && (
        <Alert variant="destructive" className="mb-12">
          <AlertCircleIcon className="pr-2" />
          <a href="/system/features#openvswitch">
            <Button className="float-right mb-8 ml-4">
              <PackageCheckIcon className="mr-2 h-6 w-6" />
              Set Up
            </Button>
          </a>
          <AlertTitle>Open vSwitch not configured!</AlertTitle>
          <AlertDescription>
            Hyparvisor uses Open vSwitch for network administartion. Please set
            up Open vSwitch. This can be done by pressing "Set Up" button.
            Alternatively you can manually configure Open vSwitch. More
            information about manual configuration can be found in our
            documentation.
          </AlertDescription>
        </Alert>
      )}

      {interfaces
        .filter((x) => x.isPhysical)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((iface) => (
          <div
            className="mb-2 flex-row flex items-center flex-wrap"
            key={iface.name}
          >
            <ChevronsLeftRightEllipsisIcon className="inline-block w-6 h-6 mr-2 flex-shrink-0" />
            <span className="flex-shrink-0">{iface.name}</span>
            <LinkIcon className="inline-block w-4 h-4 mx-2 flex-shrink-0" />
            {iface.ovsSwitch ? (
              iface.delete ? (
                countdownMs(now, iface.delete) > 9.5 * 60 * 1000 ? (
                  <MaterialProgress />
                ) : (
                  <Alert className="max-w-lg">
                    <AlertTriangleIcon />
                    <AlertTitle>Confirmation required!</AlertTitle>
                    <AlertDescription>
                      <p>
                        Auto confirmation of your changes failed. The server
                        probably got a new IP. Please access the server using
                        its new address to confirm your changes. The
                        confirmation itself happens automatically once the
                        correct network page is opened.
                      </p>
                      <p className="text-center mt-5">
                        This configuration will be reset in{' '}
                        <strong>{countdown(now, iface.delete)}</strong>.
                      </p>
                    </AlertDescription>
                  </Alert>
                )
              ) : (
                (() => {
                  const vSwitch = switches.find(
                    (s) => s.name === iface.ovsSwitch
                  );
                  return (
                    <VSwitch
                      key={vSwitch?.name}
                      vSwitch={vSwitch}
                      onRefresh={refreshSwitchesAndInterfaces}
                      switches={switches}
                      setSwitches={setSwitches}
                    />
                  );
                })()
              )
            ) : (
              <Button
                variant="ghost"
                onClick={async () => {
                  const deleteDate = new Date(Date.now() + 10 * 60 * 1000);
                  setInterfaces([
                    ...interfaces.filter((i) => i.name !== iface.name),
                    {
                      ...iface,
                      ovsSwitch: iface + '-port',
                      delete: deleteDate.toISOString(),
                      ignore: true,
                    },
                  ]);

                  // If we cut the connection we are currently using we will
                  // trigger a timeout. Do not wait for more than a few seconds.
                  const ac = new AbortController();
                  const timeoutId = setTimeout(() => {
                    ac.abort();
                  }, 3000);
                  try {
                    await client.system.createSwitchForInterface.mutate(
                      {
                        iface: iface.name,
                      },
                      { signal: ac.signal }
                    );
                    clearTimeout(timeoutId);
                  } catch (error: any) {
                    if (error?.name === 'AbortError') {
                      console.log(
                        'Creating switch for interface timed out!',
                        iface.name
                      );
                    } else console.error(error);
                  }

                  const interval = setInterval(async () => {
                    try {
                      const ifaces = await client.system.listInterfaces.query();
                      setInterfaces(ifaces);
                      clearInterval(interval);
                      return;
                    } catch {}
                    if (Date.now() > +deleteDate) clearInterval(interval);
                  }, 3000);
                }}
              >
                <NetworkIcon className="mr-2" />
                <span>Create Virtual Switch</span>
              </Button>
            )}
          </div>
        ))}
      <div className="flex gap-4 flex-wrap">
        {switches
          // Switches of a physical interface are shown in its row above. Other
          // ports, like the tap devices of running VMs, must not hide them.
          .filter(
            (s) =>
              !interfaces.some((i) => i.isPhysical && i.ovsSwitch === s.name)
          )
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((sw) => (
            <VSwitch
              key={sw.name}
              vSwitch={sw}
              onRefresh={refreshSwitchesAndInterfaces}
              switches={switches}
              setSwitches={setSwitches}
            />
          ))}
      </div>

      <h2 className="mt-8 text-xl">Virtual Networks</h2>
      <div className="flex flex-row-reverse">
        <Link to="edit/0">
          <Button variant="secondary">
            <PlusIcon className="mr-2 h-4 w-4" />
            <span>Add Virtual Network</span>
          </Button>
        </Link>
      </div>
      {networks.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>autostart</th>
              <th></th>
              <th>Name</th>
              {/* <th>UUID</th> */}
              <th>active</th>
              <th>persistant</th>
              <th>bridge</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {networks
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((network) => (
                <tr key={network.name}>
                  <td>
                    <ToggleSwitch
                      checked={network.autostart}
                      onCheckedChange={async (value) => {
                        console.log('autostart', network.uuid, value);
                        await client.vm.setNetworkAutostart.mutate({
                          uuid: 'virtual',
                          autostart: true,
                        });
                        //setNetworks(await client.vm.getNetworks.query());
                      }}
                    />
                  </td>
                  <td>
                    <Button
                      variant="ghost"
                      onClick={async () => {
                        await client.vm.startNetwork.mutate({
                          uuid: network.uuid,
                          start: !network.active,
                        });
                        setNetworks(await client.vm.getNetworks.query());
                      }}
                    >
                      {network.active ? <SquareIcon /> : <PlayIcon />}
                    </Button>
                  </td>
                  <td>{network.name}</td>
                  {/* <td>{network.uuid}</td> */}

                  <td>{network.active ? 'yes' : 'no'}</td>
                  <td>{network.persistent ? 'yes' : 'no'}</td>
                  <td>{network.bridge}</td>
                  <td>
                    <Link to={'edit/' + encodeURIComponent(network.uuid)}>
                      <Button variant="ghost">
                        <PencilIcon />
                      </Button>
                    </Link>
                    <Button
                      variant="destructive"
                      title="Delete"
                      onClick={async () => {
                        if (
                          !confirm(
                            `Do you really want to delete "${network.name}"?`
                          )
                        )
                          return;
                        await client.vm.removeNetwork.mutate({
                          uuid: network.uuid,
                        });
                        setNetworks(await client.vm.getNetworks.query());
                      }}
                    >
                      <Trash2Icon />
                    </Button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : (
        <div className="flex flex-col items-center">
          <NetworkIcon className="h-40 w-40 opacity-25" />

          <p className="text-center text-3xl opacity-25">
            <Link to="edit/0">
              It seems as there are not networks available.
              <br />
              Click here to create your first network.
            </Link>
          </p>
        </div>
      )}
    </StandardLayout>
  );
  function getNextVSwitchName() {
    for (let i = 1; ; i++) {
      const name = 'br-sw' + i;
      if (!switches.some((s) => s.name === name)) return name;
    }
  }
  async function refreshSwitchesAndInterfaces() {
    const serverInterfaces = await client.system.listInterfaces.query();
    setInterfaces(serverInterfaces);
    const serverSwitches = await client.system.listSwitches.query();
    const switches = [] as Switch[];
    for (const sw of serverSwitches) {
      switches.push({
        name: sw.name,
        ports: sw.ports.map((p) => p.name),
        interface:
          serverInterfaces.find((i) => i.ovsSwitch === sw.name) ?? null,
        alias: null,
        power:
          serverInterfaces.find((i) => i.name === sw.name)?.power ?? 'unknown',
      });
    }
    setSwitches(switches);
  }
}

type VSwitchProps = {
  vSwitch?: Switch;
  onRefresh?: () => void;
  switches?: Switch[];
  setSwitches?: (switches: Switch[]) => void;
};
function VSwitch({ vSwitch, onRefresh, switches, setSwitches }: VSwitchProps) {
  return (
    <div className="inline-flex p-2 border-2 border-gray-500 rounded-xl flex-col gap-2 items-center">
      <div className="self-stretch flex items-center">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="font-bold text-xs flex gap-2 w-full p-2"
            >
              <ArrowRightLeftIcon className="w-4 h-4" />
              <span>{vSwitch?.alias || vSwitch?.name + ''}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <EthernetPortIcon className="mr-2" /> Add Port
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent>
                  {(switches ?? ([] as Switch[]))
                    .filter((s) => s.name !== vSwitch?.name)
                    .map((s) => (
                      <DropdownMenuItem
                        key={s.name}
                        onClick={async () => {
                          if (!vSwitch) return;
                          if (setSwitches) {
                            const tempSwitches = [
                              ...(switches ?? ([] as Switch[])).map((sw) => {
                                if (sw.name === vSwitch.name) {
                                  return {
                                    ...sw,
                                    ports: [...sw.ports, 'creating...'],
                                  };
                                }
                                if (sw.name === s.name) {
                                  return {
                                    ...sw,
                                    ports: [...sw.ports, 'creating...'],
                                  };
                                }
                                return sw;
                              }),
                            ];
                            setSwitches(tempSwitches);
                          }

                          await client.system.connectSwitches.mutate({
                            bridgeA: vSwitch.name,
                            bridgeB: s.name,
                          });
                          if (onRefresh) onRefresh();
                        }}
                      >
                        <ArrowLeftRightIcon className="mr-2" /> {s.name}
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
            <DropdownMenuItem
              onClick={async () => {
                if (!vSwitch) return;
                if (vSwitch.interface)
                  await client.system.removeSwitchForInterface.mutate({
                    iface: vSwitch.interface.name,
                  });
                else
                  await client.system.removeSwitch.mutate({
                    bridgeName: vSwitch.name,
                  });
                if (onRefresh) onRefresh();
              }}
            >
              <Trash2Icon className="mr-2" /> Remove Switch
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              className="p-2"
              onClick={async () => {
                if (!vSwitch) return;
                if (vSwitch.interface && vSwitch.power === 'up') {
                  if (
                    !confirm(
                      `Are you sure you want to turn down "${vSwitch.name}"?` +
                        ` This will disconnect the interface` +
                        ` "${vSwitch.interface.name}".` +
                        `\nYou might lose connection to the server if you` +
                        ` are connected through this interface!`
                    )
                  )
                    return;
                }
                client.system.setInterfacePower.mutate({
                  iface: vSwitch.name,
                  power: vSwitch.power === 'up' ? 'down' : 'up',
                });
                if (onRefresh) onRefresh();
              }}
            >
              {vSwitch?.power === 'up' ? (
                <PowerIcon className="w-4 h-4 text-green-500" />
              ) : (
                <PowerOffIcon className="w-4 h-4 text-red-500" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p className="text-center">
              {`Switch "${vSwitch?.name ?? ''}" is ${(vSwitch?.power ?? 'unknown').toUpperCase()}.`}
              <br />
              {`Click to turn it ${(vSwitch?.power ?? 'unknown') === 'down' ? 'UP' : 'DOWN'}.`}
            </p>
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="flex items-center gap-4 flex-wrap">
        {(vSwitch?.ports ?? [])
          .filter((p) => p !== vSwitch?.name)
          .map((name, i) => (
            <DropdownMenu key={i}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="inline-flex flex-col items-center p-2 h-16"
                  disabled={name.indexOf('.') >= 0}
                >
                  <EthernetPortIcon className="w-6 h-6" />
                  <span>
                    {getSwitchAliasOrName(
                      getOppositePort(name, switches ?? []).switch
                    ) ?? name}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  disabled={vSwitch?.interface?.name === name}
                  onClick={async () => {
                    if (!vSwitch) return;
                    if (vSwitch.interface?.name === name) {
                      alert('Can not delete interface port!');
                      return;
                    }

                    const { switch: oppositeSwitch, port: oppositePort } =
                      getOppositePort(name, switches ?? []);

                    if (setSwitches) {
                      const tempSwitches = [
                        ...(switches ?? ([] as Switch[])).map((s) => {
                          if (s.name === vSwitch.name) {
                            return {
                              ...s,
                              ports: [
                                ...s.ports.filter((p) => p !== name),
                                'removing...',
                              ],
                            };
                          }
                          if (
                            oppositeSwitch &&
                            s.name === oppositeSwitch.name
                          ) {
                            return {
                              ...s,
                              ports: [
                                ...s.ports.filter((p) => p !== oppositePort),
                                'removing...',
                              ],
                            };
                          }
                          return s;
                        }),
                      ];
                      setSwitches(tempSwitches);
                    }

                    // Delete opposite (if it has no interface assigned)
                    if (oppositeSwitch && !oppositeSwitch.interface) {
                      await client.system.removeInterfaceFromSwitch.mutate({
                        bridgeName: oppositeSwitch.name,
                        iface: oppositePort,
                      });
                    }

                    await client.system.removeInterfaceFromSwitch.mutate({
                      bridgeName: vSwitch.name,
                      iface: name,
                    });

                    // Delete opposite (if it has an interface assigned)
                    if (oppositeSwitch && oppositeSwitch.interface) {
                      await client.system.removeInterfaceFromSwitch.mutate({
                        bridgeName: oppositeSwitch.name,
                        iface: oppositePort,
                      });
                    }
                    if (onRefresh) onRefresh();
                  }}
                >
                  <UnplugIcon className="mr-2" /> Remove connection
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
      </div>
    </div>
  );
}

function getOppositePort(port: string, switches: Switch[]) {
  let oppositePortName = port.replace(/^pa-/, 'pb-');
  if (oppositePortName === port) oppositePortName = port.replace(/^pb-/, 'pa-');
  if (oppositePortName === port) return { switch: null, port }; // No opposite
  for (const sw of switches) {
    if (sw.ports.includes(oppositePortName))
      return { switch: sw, port: oppositePortName };
  }
  return { switch: null, port: oppositePortName };
}
function getSwitchAliasOrName(sw: Switch | null | undefined) {
  if (!sw) return sw;
  return sw.alias || sw.name;
}

function countdownMs(now: Date, then: Date | string) {
  if (typeof then === 'string') then = new Date(then);
  const ms = +then - +now;
  return ms;
}
function countdown(now: Date, then: Date | string) {
  const ms = countdownMs(now, then);
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return (minutes % 60) + ':' + ('' + (seconds % 60)).padStart(2, '0');
}
