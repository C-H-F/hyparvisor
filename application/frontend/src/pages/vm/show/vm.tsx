import StandardLayout from '@/components/layout/standard-layout';
import { Button } from '@/components/shadcn/ui/button';
import { Skeleton } from '@/components/shadcn/ui/skeleton';
import { useAsyncEffect, useInterval } from '@/lib/react-utils';
import { client } from '@/trpc-client';
import {
  ArrowRightLeftIcon,
  Component,
  Cpu,
  Disc,
  DiscIcon,
  Edit2Icon,
  Eraser,
  HardDrive,
  HardDriveIcon,
  KeyboardIcon,
  MemoryStick,
  Monitor,
  MoreVertical,
  MouseIcon,
  NetworkIcon,
  PauseIcon,
  PlayIcon,
  PlusCircle,
  SaveIcon,
  ServerCogIcon,
  SquareIcon,
  TabletIcon,
} from 'lucide-react';
import { ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import bytes from 'bytes-iec';
import { Device, GraphicsDevice, VmDefinition, VmInfo } from '@/models';
import { CpuConfigurationDialog } from '@/components/dialogs/cpu-configuration-dialog';
import { MemoryConfigurationDialog } from '@/components/dialogs/memory-configuration-dialog';
import ComboBox from '@/components/combobox';
import { OsLogo } from '@/components/os-logo';
import { SortableArrayList } from '@/components/sortable-list/sortable-array-list';
import { SortableList } from '@/components/sortable-list';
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
import { selectFile } from '@/components/file-selector';
import { cn } from '@/lib/shadcn-utils';
import { GamepadIcon } from 'lucide-react';
import { Input } from '@/components/shadcn/ui/input';
import deepDiff, { applyChange } from 'deep-diff';
import { ScreenPreview } from './screen-preview';
import { useToast } from '@/components/shadcn/ui/use-toast';
import { Toggle } from '@/components/shadcn/ui/toggle';
import { BackupDialog } from '@/components/backup-dialog';
import { PinMenu, type PinLevel } from '@/components/pin-menu';
import {
  useCommandAvailable,
  VmFeatureBanner,
} from '@/components/vm-feature-banner';

type Drive = Awaited<
  ReturnType<typeof client.system.listDrives.query>
>[number];

type OperatingSystem = Awaited<
  ReturnType<typeof client.vm.listOperatingSystems.query>
>[0];

type ExtendedVmInfo = VmInfo & { virtual: boolean };

// The folder of the Hyparvisor storage for this kind of file.
async function getDefaultPath(folder: 'disks' | 'iso') {
  const { path } = await client.system.getStorageInfo.query();
  return `${path}/${folder}`;
}

export default function ShowVm() {
  const { id: rawId } = useParams();
  const [info, setInfo] = useState<ExtendedVmInfo | null>(null);
  const [definition, setDefinition] = useState<VmDefinition | null>(null);
  const [sourceDefinition, setSourceDefinition] = useState<VmDefinition | null>(
    null
  );
  const [operatingSystems, setOperatingSystems] = useState<OperatingSystem[]>(
    []
  );
  const [editName, setEditName] = useState(false);
  const [backup, setBackup] = useState(false);
  // Without /dev/kvm, a VM can only be emulated by QEMU.
  const [kvmAvailable, setKvmAvailable] = useState<boolean | undefined>();
  const [networkAdapters, setNetworkAdapters] = useState<
    {
      name: string;
      uuid: string;
    }[]
  >([]);
  const [switches, setSwitches] = useState<{ name: string }[]>([]);
  const [drives, setDrives] = useState<Drive[]>([]);
  const { toast } = useToast();
  const id = rawId ?? '';
  const virshAvailable = useCommandAvailable('virsh');
  const osinfoAvailable = useCommandAvailable('osinfo-query');
  // Without virsh, the banner explains what is missing, loading would only
  // fail.
  const canLoad = virshAvailable !== undefined && virshAvailable !== false;
  useAsyncEffect(async function () {
    if (!canLoad) return;
    client.system.listDrives
      .query()
      .then(setDrives)
      .catch(() => setDrives([]));
    const networks = await client.vm.getNetworks.query();
    setNetworkAdapters(networks.map((x) => ({ name: x.name, uuid: x.uuid })));
    {
      const switches = await client.system.listSwitches.query();
      console.log('switches', switches);
      setSwitches(
        switches.map((s) => ({
          name: s.name,
        }))
      );
    }
  }, [canLoad]);
  useAsyncEffect(async function () {
    // Without osinfo-query, a banner points to the feature package.
    if (osinfoAvailable === undefined || osinfoAvailable === false) return;
    setOperatingSystems(await client.vm.listOperatingSystems.query());
  }, [osinfoAvailable]);
  useAsyncEffect(async function () {
    if (virshAvailable === undefined) return;
    const kvm = await client.vm.isKvmAvailable.query().catch(() => undefined);
    setKvmAvailable(kvm);
    if (!id) {
      const definition: VmDefinition = {
        name: 'New VM',
        vcpuCount: 1,
        memory: 1024 * 1024 * 1024,
        bootDevices: [],
        devices: [
          {
            deviceType: 'input',
            inputDevice: 'mouse',
            bus: 'ps2',
          },
          {
            deviceType: 'input',
            inputDevice: 'keyboard',
            bus: 'usb',
          },
          {
            deviceType: 'input',
            inputDevice: 'tablet',
            bus: 'usb',
          },
          {
            deviceType: 'graphics',
            graphicsDevice: 'vnc',
            port: -1,
            autoport: true,
            // The server sets the VNC address of the host.
            listenAddress: '127.0.0.1',
            listenType: 'address',
          },
        ],
        description: '',
        hypervisor: kvm === false ? 'qemu' : 'kvm',
        title: '',
        uuid: '',
        osId: 'unknown',
        osArch: 'x86_64',
        osType: 'hvm',
        acpi: true,
        apic: true,
      };
      setDefinition(definition);
      setSourceDefinition(definition);
      setInfo({
        virtual: true,
        state: 'undefined',
      });
      return;
    }
    if (virshAvailable === false) return;
    await refreshData();
  }, [virshAvailable]);
  const stopInterval = useInterval(
    async (state) => {
      if (state !== 'running') stopInterval();
      const name = id ?? '';
      const info = await client.vm.getInfo.query({ name });
      if (info.state != 'running') {
        stopInterval();
        setInfo({ ...info, virtual: false });
        return;
      }
    },
    1000,
    info?.state
  );
  const definitionChanged =
    JSON.stringify(definition) !== JSON.stringify(sourceDefinition);

  return (
    <StandardLayout>
      {virshAvailable === false && <VmFeatureBanner missing="virsh" />}
      {virshAvailable && osinfoAvailable === false && (
        <VmFeatureBanner missing="osinfo-query" />
      )}
      <div className="absolute -mt-10">
        <Link to="/vm">
          <Button variant="link">Back</Button>
        </Link>

        <Link to={'/vm/xml/' + id}>
          <Button variant="link">XML</Button>
        </Link>

        <Button variant="link" onClick={() => setBackup(true)}>
          Backup
        </Button>

        {rawId && definition && (
          <PinMenu
            name={id}
            pin={
              definition.pin === 'pinned' || definition.pin === 'important'
                ? (definition.pin as PinLevel)
                : null
            }
            onChange={(pin) =>
              setDefinition({ ...definition, pin: pin ?? undefined })
            }
          />
        )}
      </div>
      {backup && <BackupDialog name={id} onClose={() => setBackup(false)} />}

      {info && definition ? (
        <>
          <div className="my-3 flex flex-row items-center gap-3">
            <ComboBox
              values={operatingSystems.reduce(
                (prev, curr) => {
                  prev[curr.id] = (
                    <span className="whitespace-nowrap">
                      <OsLogo
                        osId={curr.id}
                        className="mr-2 inline-block h-5 w-5"
                      />
                      <span>{curr.name}</span>
                    </span>
                  );
                  return prev;
                },
                {} as Record<string, ReactNode>
              )}
              trigger={
                <Button
                  variant="ghost"
                  className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-secondary p-1"
                >
                  <OsLogo osId={definition.osId} />
                </Button>
              }
              selected={definition.osId}
              onSelect={(osId) => {
                setDefinition({ ...definition, osId });
              }}
            />
            <div className="flex flex-col">
              <div className="flex flex-row items-center">
                {editName ? (
                  <Input
                    className="w-56"
                    value={definition.name}
                    onChange={(evt) => {
                      setDefinition({ ...definition, name: evt.target.value });
                    }}
                  />
                ) : (
                  <h2 className="mt-3 text-lg">{definition.name}</h2>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    setEditName(!editName);
                  }}
                  className="p-2 opacity-50"
                >
                  <Edit2Icon className="h-4 w-4" />
                </Button>
              </div>
              <div className="-mt-2">
                <span
                  className={cn(
                    'text-xs',
                    info.state === 'running' && 'text-green-500',
                    info.state === 'shut off' && 'text-red-500'
                  )}
                >
                  ({info.state})
                </span>
              </div>
            </div>
            <span className="flex-grow"></span>
            {definitionChanged && id && (
              <Button
                variant="ghost"
                className="reset"
                onClick={async () => {
                  let value = sourceDefinition;
                  try {
                    value = await client.vm.getDefinition.query({
                      name: id ?? '',
                    });
                    setSourceDefinition(value);
                  } catch (_) {}
                  setDefinition(value);
                }}
              >
                <Eraser />
              </Button>
            )}
            {(definitionChanged || !id) && (
              <Button
                variant="ghost"
                className="submit"
                onClick={async () => {
                  const differences = definition; //TODO: Set differences only!
                  if (
                    id &&
                    sourceDefinition &&
                    definition.name !== sourceDefinition.name
                  ) {
                    await client.vm.rename.mutate({
                      oldName: sourceDefinition.name,
                      newName: definition.name,
                    });
                  }

                  const usedBridgeNames = (differences.devices ?? [])
                    .map((d) =>
                      d.deviceType === 'interface' &&
                      d.interfaceType === 'network'
                        ? d.sourceNetwork
                        : null
                    )
                    .filter((x) => x !== null) as string[];

                  // Automatically add networks for bridges without network.
                  if (usedBridgeNames.length > 0) {
                    //const switches = await client.system.listSwitches.query();
                    const networks = await client.vm.getNetworks.query();
                    console.log({ usedBridgeNames, networks });
                    for (const usedBridgeName of usedBridgeNames) {
                      if (!usedBridgeName) continue;
                      if (!networks.some((n) => n.bridge === usedBridgeName)) {
                        // Create network for the used bridge.
                        const uuid =
                          await client.vm.setNetworkDefinition.mutate({
                            name: usedBridgeName,
                            bridge: {
                              name: usedBridgeName,
                            },
                            forward: {
                              mode: 'bridge',
                            },
                            description:
                              'From Hyparvisor automatically created' +
                              'network for bridge "' +
                              usedBridgeName +
                              '"',
                            openvswitch: true,
                          });
                        await client.vm.setNetworkAutostart.mutate({
                          uuid,
                          autostart: true,
                        });
                        await client.vm.startNetwork.mutate({ uuid });
                      }
                    }
                  }

                  try {
                    await client.vm.setDefinition.mutate(differences);
                  } catch (exc) {
                    toast({
                      variant: 'destructive',
                      title: 'Could not save VM',
                      description:
                        ((exc as any)?.shape?.message ?? JSON.stringify(exc)) +
                        '',
                      duration: 10000,
                    });
                    return;
                  }

                  if (!id || sourceDefinition?.name !== definition.name) {
                    window.location.href =
                      '/vm/show/' + encodeURIComponent(definition.name);
                  }
                  {
                    const value = await client.vm.getDefinition.query({
                      name: id ?? '',
                    });
                    setSourceDefinition(value);
                    setDefinition(value);
                  }
                  setInfo({
                    ...(await client.vm.getInfo.query({ name: id })),
                    virtual: false,
                  });
                }}
              >
                <SaveIcon />
              </Button>
            )}
            <div
              className="stateButtons"
              style={{ display: info.virtual ? 'none' : '' }}
            >
              <Button
                variant="ghost"
                onClick={async () => {
                  if (info.state === 'paused') {
                    try {
                      await client.vm.resume.mutate({ name: id });
                    } catch (exc) {
                      const errorMessage =
                        ((exc as any)?.shape?.message ?? JSON.stringify(exc)) +
                        '';
                      toast({
                        variant: 'destructive',
                        title: 'Could not start VM',
                        description: errorMessage,
                        duration: 10000,
                      });
                    }
                  } else {
                    try {
                      await client.vm.start.mutate({ name: id });
                    } catch (exc) {
                      const errorMessage =
                        ((exc as any)?.shape?.message ?? JSON.stringify(exc)) +
                        '';
                      toast({
                        variant: 'destructive',
                        title: 'Could not start VM',
                        description: errorMessage,
                        duration: 10000,
                      });
                    }
                  }
                  await refreshData();
                }}
                style={{
                  display: info.state === 'running' ? 'none' : '',
                }}
              >
                <PlayIcon />
              </Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  try {
                    await client.vm.pause.mutate({ name: id });
                  } catch (exc) {
                    const errorMessage =
                      ((exc as any)?.shape?.message ?? JSON.stringify(exc)) +
                      '';
                    toast({
                      variant: 'destructive',
                      title: 'Could not start VM',
                      description: errorMessage,
                      duration: 10000,
                    });
                  }
                  await refreshData();
                }}
                style={{
                  display:
                    info.state === 'paused' || info.state === 'shut off'
                      ? 'none'
                      : '',
                }}
              >
                <PauseIcon />
              </Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  try {
                    await client.vm.stop.mutate({ name: id, force: true });
                  } catch (exc) {
                    const errorMessage =
                      ((exc as any)?.shape?.message ?? JSON.stringify(exc)) +
                      '';
                    toast({
                      variant: 'destructive',
                      title: 'Could not start VM',
                      description: errorMessage,
                      duration: 10000,
                    });
                  }
                  await refreshData();
                }}
                style={{
                  display: info.state === 'shut off' ? 'none' : '',
                }}
              >
                <SquareIcon />
              </Button>
            </div>
          </div>
          <div className="masonry">
            <div className="inline-flex flex-col items-stretch gap-3">
              <div
                className="flex h-48 flex-col items-center overflow-hidden rounded-sm border-4 border-gray-800 bg-gray-800"
                onClick={async () => {
                  const vncToken = await client.vm.getVncToken.query({
                    name: id ?? definition.name,
                  });
                  window.open(
                    '/novnc/vnc.html?path=websockify/' +
                      vncToken +
                      '&autoconnect=1'
                  );
                }}
              >
                <ScreenPreview
                  name={
                    info.state === 'running' || info.state === 'paused'
                      ? id
                      : ''
                  }
                />
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <CpuConfigurationDialog
                cpuDetails={{ vcpuCount: definition.vcpuCount }}
                onSave={async (cpuDetails) => {
                  setDefinition({
                    ...definition,
                    vcpuCount: cpuDetails.vcpuCount,
                  });
                }}
              >
                <Button
                  variant="outline"
                  className="flex-row px-0 py-7 text-left"
                >
                  <Cpu className="mr-3 h-14 w-14 p-2" />
                  <div className="flex flex-grow flex-col justify-center">
                    {info.state == 'running' ? (
                      <>
                        <p>{info.cpus} CPUs</p>
                        <p>{info.cpuTime}</p>
                      </>
                    ) : (
                      <>
                        <p>{definition.vcpuCount} CPUs</p>
                      </>
                    )}
                  </div>
                </Button>
              </CpuConfigurationDialog>
              <MemoryConfigurationDialog
                memoryDetails={{ memorySize: definition.memory }}
                onSave={async (memoryDetails) => {
                  setDefinition({
                    ...definition,
                    memory: memoryDetails.memorySize,
                  });
                }}
              >
                <Button
                  variant="outline"
                  className="flex-row px-0 py-7 text-left"
                >
                  <MemoryStick className="mr-3 h-14 w-14 p-2" />
                  <div className="flex flex-grow flex-col justify-center">
                    {info.state == 'running' ? (
                      <>
                        {bytes.format(info.usedMemory ?? 0, { mode: 'binary' })}
                        {' / '}
                        {bytes.format(info.maxMemory ?? 0, { mode: 'binary' })}
                      </>
                    ) : (
                      <>{bytes.format(definition.memory, { mode: 'binary' })}</>
                    )}
                  </div>
                </Button>
              </MemoryConfigurationDialog>
              <div className="flex flex-row items-center space-x-1">
                <span className="mr-4">Boot from</span>
                <Toggle
                  aria-label="Floppy"
                  pressed={definition.bootDevices?.includes('fd')}
                  onPressedChange={(val) => {
                    toggleBootDevice('fd', val, definition);
                  }}
                >
                  <SaveIcon />
                </Toggle>
                <Toggle
                  aria-label="Optical Disc"
                  pressed={definition.bootDevices?.includes('cdrom')}
                  onPressedChange={(val) => {
                    toggleBootDevice('cdrom', val, definition);
                  }}
                >
                  <DiscIcon />
                </Toggle>
                <Toggle
                  aria-label="Harddrive"
                  pressed={definition.bootDevices?.includes('hd')}
                  onPressedChange={(val) => {
                    toggleBootDevice('hd', val, definition);
                  }}
                >
                  <HardDriveIcon />
                </Toggle>
                <Toggle
                  aria-label="Network"
                  pressed={definition.bootDevices?.includes('network')}
                  onPressedChange={(val) => {
                    toggleBootDevice('network', val, definition);
                  }}
                >
                  <NetworkIcon />
                </Toggle>
              </div>
              <div className="flex flex-row items-center space-x-1">
                <span className="mr-4">Hyparvisor</span>
                <Toggle
                  pressed={definition.hypervisor === 'kvm'}
                  disabled={
                    kvmAvailable === false && definition.hypervisor !== 'kvm'
                  }
                  title={
                    kvmAvailable === false
                      ? 'This host has no hardware virtualization (/dev/kvm).'
                      : undefined
                  }
                  onPressedChange={(val) => {
                    if (!val) return;
                    setDefinition({ ...definition, hypervisor: 'kvm' });
                  }}
                >
                  KVM
                </Toggle>
                <Toggle
                  pressed={definition.hypervisor === 'qemu'}
                  onPressedChange={(val) => {
                    if (!val) return;
                    setDefinition({ ...definition, hypervisor: 'qemu' });
                  }}
                >
                  QEMU
                </Toggle>
              </div>
              {kvmAvailable === false && (
                <p className="text-xs text-muted-foreground">
                  No hardware virtualization on this host: VMs run emulated by
                  QEMU, much slower.
                  {definition.hypervisor === 'kvm' &&
                    ' Switch to QEMU to start this VM here.'}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-3">
              <div className="flex">
                <h2 className="flex-grow">Devices</h2>
                <DropdownMenu>
                  <DropdownMenuTrigger className="mx-5">
                    <PlusCircle className="mr-2 inline-block" />
                    Add Device
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <MouseIcon className="mr-2 inline-block" /> Add HID
                      </DropdownMenuSubTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuSubContent>
                          <DropdownMenuItem
                            onClick={() => {
                              addDeviceToDefinition({
                                deviceType: 'input',
                                inputDevice: 'keyboard',
                                bus: 'usb',
                              });
                            }}
                          >
                            <KeyboardIcon className="mr-2 inline-block" /> Add
                            Keyboard
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              addDeviceToDefinition({
                                deviceType: 'input',
                                inputDevice: 'mouse',
                                bus: 'ps2',
                              });
                            }}
                          >
                            <MouseIcon className="mr-2 inline-block" /> Add
                            Mouse
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              addDeviceToDefinition({
                                deviceType: 'input',
                                inputDevice: 'tablet',
                                bus: 'usb',
                              });
                            }}
                          >
                            <TabletIcon className="mr-2 inline-block" /> Add
                            Tablet
                          </DropdownMenuItem>
                        </DropdownMenuSubContent>
                      </DropdownMenuPortal>
                    </DropdownMenuSub>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <HardDrive className="mr-2 inline-block" /> Add Storage
                        Device
                      </DropdownMenuSubTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuSubContent>
                          <DropdownMenuItem
                            onClick={async () => {
                              const file = await selectFile({
                                path: await getDefaultPath('disks'),
                                filters: {
                                  '\\.(qcow2|raw)$':
                                    'Disk Images (*.qcow2, *.raw)',
                                  '.*': 'All Files',
                                },
                              });
                              if (file == null) return;
                              addDeviceToDefinition({
                                deviceType: 'disk',
                                type: 'file',
                                source: { type: 'file', value: file },
                                device: 'disk',
                                driver: {},
                                target: { bus: 'sata', dev: getNextHdDev() },
                                readonly: false,
                              });
                            }}
                          >
                            <HardDrive className="mr-2 inline-block" />
                            Add Hard Disk
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={async () => {
                              const file = await selectFile({
                                path: await getDefaultPath('iso'),
                                filters: {
                                  '\\.iso$': 'ISO Files (*.iso)',
                                  '.*': 'All Files',
                                },
                              });
                              if (file == null) return;

                              addDeviceToDefinition({
                                deviceType: 'disk',
                                type: 'file',
                                source: { type: 'file', value: file },
                                device: 'cdrom',
                                driver: {},
                                target: { bus: 'sata', dev: getNextHdDev() },
                                readonly: true,
                              });
                            }}
                          >
                            <Disc className="mr-2 inline-block" />
                            Add Optical Drive
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={async () => {
                              const file = await selectFile({
                                path: await getDefaultPath('disks'),
                                filters: {
                                  '\\.img$': 'Floppy image (*.img)',
                                  '.*': 'All Files',
                                },
                              });
                              if (file == null) return;
                              addDeviceToDefinition({
                                deviceType: 'disk',
                                type: 'file',
                                source: { type: 'file', value: file },
                                device: 'floppy',
                                driver: {},
                                target: {},
                                readonly: false,
                              });
                            }}
                          >
                            <SaveIcon className="mr-2 inline-block" />
                            Add Floppy Drive
                          </DropdownMenuItem>
                          {freeDrives().map((drive) => (
                            <DropdownMenuItem
                              key={drive.byId}
                              onClick={() => {
                                // The VM writes to the drive directly, no
                                // image in between.
                                addDeviceToDefinition({
                                  deviceType: 'disk',
                                  type: 'block',
                                  device: 'disk',
                                  source: { type: 'block', value: drive.byId! },
                                  driver: {
                                    name: 'qemu',
                                    type: 'raw',
                                    cache: 'none',
                                    io: 'native',
                                  },
                                  target: { bus: 'sata', dev: getNextHdDev() },
                                  readonly: false,
                                });
                              }}
                            >
                              <HardDrive className="mr-2 inline-block" />
                              Add Physical Drive {drive.model ?? drive.path} (
                              {bytes.format(drive.size, {
                                mode: 'binary',
                                unitSeparator: ' ',
                                decimalPlaces: 0,
                              })}
                              )
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuPortal>
                    </DropdownMenuSub>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <NetworkIcon className="mr-2 inline-block" />
                        Add Network Adapter
                      </DropdownMenuSubTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuSubContent>
                          {switches.map((s) => (
                            <DropdownMenuItem
                              key={s.name}
                              onClick={async () => {
                                addDeviceToDefinition({
                                  deviceType: 'interface',
                                  interfaceType: 'network',
                                  model: 'virtio',
                                  sourceNetwork: s.name,
                                });
                              }}
                            >
                              <ArrowRightLeftIcon className="mr-2 inline-block" />
                              {s.name}
                            </DropdownMenuItem>
                          ))}
                          {networkAdapters.map((network) => (
                            <DropdownMenuItem
                              key={network.uuid}
                              onClick={async () => {
                                addDeviceToDefinition({
                                  deviceType: 'interface',
                                  interfaceType: 'network',
                                  sourceNetwork: network.name,
                                });
                              }}
                            >
                              <NetworkIcon className="mr-2 inline-block" />
                              {network.name}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuPortal>
                    </DropdownMenuSub>
                    <DropdownMenuItem>
                      <Cpu className="mr-2 inline-block" />
                      Add Generic Device
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <SortableArrayList
                items={definition.devices}
                onChange={(devices) =>
                  setDefinition({ ...definition, devices })
                }
                renderItem={(device, index) => {
                  let key = '';
                  let text = 'Unknown device';
                  let icon = <Component />;
                  if (
                    device.deviceType === 'graphics' &&
                    device.graphicsDevice === 'vnc'
                  ) {
                    // With autoport, the port is only known while running.
                    const port = (device as GraphicsDevice).port ?? -1;
                    key = `vnc@${port}`;
                    text = port >= 0 ? `VNC @ ${port}` : 'VNC';
                    icon = <Monitor />;
                  }
                  if (
                    device.deviceType === 'disk' &&
                    device.device === 'cdrom' &&
                    device.source?.type === 'file'
                  ) {
                    key = `cdrom@${device.source.value}`;
                    text = `${device.source.value}`;
                    icon = <Disc />;
                  }
                  if (
                    device.deviceType === 'disk' &&
                    device.device === 'disk' &&
                    device.source?.type === 'file'
                  ) {
                    key = `disk@${device.source.value}`;
                    text = `${device.source.value}`;
                    icon = <HardDrive />;
                  }
                  if (
                    device.deviceType === 'disk' &&
                    device.source?.type === 'block'
                  ) {
                    key = `drive@${device.source.value}`;
                    text = `Physical drive ${device.source.value.replace(
                      /^\/dev\/disk\/by-id\//,
                      ''
                    )}`;
                    icon = <HardDrive />;
                  }
                  if (
                    device.deviceType === 'interface' &&
                    (device.interfaceType === 'network' ||
                      device.interfaceType === 'bridge')
                  ) {
                    if (device.sourceBridge) {
                      key = `newtork-switch@${device.sourceBridge}`;
                      text = `${device.sourceBridge}`;
                      icon = <ArrowRightLeftIcon />;
                    } else {
                      key = `network@${device.macAddress}`;
                      text = `${device.macAddress ?? 'New adapter'} -> ${device.sourceNetwork}`;
                      icon = <NetworkIcon />;
                    }
                  }
                  if (device.deviceType === 'input') {
                    key = `input@?`;
                    text = `${device.bus} ${device.inputDevice}`;
                    switch (device.inputDevice) {
                      case 'keyboard':
                        icon = <KeyboardIcon />;
                        break;
                      case 'mouse':
                        icon = <MouseIcon />;
                        break;
                      case 'tablet':
                        icon = <TabletIcon />;
                        break;
                      case 'passthrough':
                        icon = <GamepadIcon />;
                        break;
                      case 'evdev':
                        icon = <ServerCogIcon />;
                        break;
                      default:
                        icon = <Component />;
                        break;
                    }
                  }
                  return (
                    <SortableList.Item
                      id={index}
                      className="flex w-full"
                      data-key={key}
                    >
                      <SortableList.DragHandle />
                      <div className="flex flex-grow items-center">
                        {icon}
                        <span className="ml-3 flex-grow">{text}</span>
                        <DropdownMenu>
                          <DropdownMenuTrigger className="mx-5">
                            <MoreVertical className="mr-2 inline-block" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuItem
                              onClick={async () => {
                                setDefinition({
                                  ...definition,
                                  devices: [
                                    ...definition.devices.filter(
                                      (x) => x !== device
                                    ),
                                  ],
                                });
                              }}
                            >
                              Remove
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </SortableList.Item>
                  );
                }}
              />
            </div>
          </div>
        </>
      ) : (
        <Skeleton className="m-10 h-[400px]" />
      )}
    </StandardLayout>
  );
  function toggleBootDevice(
    device: NonNullable<VmDefinition['bootDevices']>[number],
    val: boolean,
    definition: VmDefinition
  ) {
    const bootDevices = new Set(definition.bootDevices || []);
    if (val) bootDevices.add(device);
    else bootDevices.delete(device);
    setDefinition({
      ...definition,
      bootDevices: [...bootDevices],
    });
  }
  function addDeviceToDefinition(device: Device) {
    if (!definition) return;
    setDefinition({
      ...definition,
      devices: [...definition.devices, device],
    });
  }
  // Drives that can be passed through: not used by the system, nothing
  // mounted into the storage, not used by a VM or already added here.
  function freeDrives() {
    const added = new Set(
      (definition?.devices ?? []).flatMap((x) =>
        x.deviceType === 'disk' && x.source?.type === 'block'
          ? [x.source.value]
          : []
      )
    );
    return drives.filter(
      (x) =>
        x.byId &&
        !x.system &&
        x.usedBy.length === 0 &&
        x.volumes.every((v) => !v.mountedAt) &&
        !added.has(x.byId)
    );
  }
  function getNextHdDev() {
    if (!definition) return 'hda';
    for (let i = 0; i < 64; i++) {
      let char = String.fromCharCode('a'.charCodeAt(0) + i);
      const result = 'hd' + char;
      let found = false;
      for (const device of definition.devices) {
        if (device.deviceType == 'disk' && device.target) {
          if (device.target.dev == result) {
            found = true;
            break;
          }
        }
      }
      if (!found) return result;
    }
    return '';
  }
  async function refreshData() {
    const name = id;
    const pInfo = client.vm.getInfo.query({ name });
    const pDefinition = client.vm.getDefinition.query({ name });

    const diff = deepDiff(sourceDefinition, definition);

    const info = await pInfo;
    const newDef = await pDefinition;
    const newModifiedDef = structuredClone(newDef);

    if (diff)
      diff.forEach((change) => applyChange(newModifiedDef, true, change));

    setInfo({ ...info, virtual: false });
    setDefinition(newModifiedDef);
    setSourceDefinition(newDef);
  }
}
