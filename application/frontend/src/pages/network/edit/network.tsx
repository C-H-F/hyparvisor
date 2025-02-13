import StandardLayout from '@/components/layout/standard-layout';
import { Checkbox } from '@/components/shadcn/ui/checkbox';
import { Input } from '@/components/shadcn/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/shadcn/ui/select';
import {
  CableIcon,
  ChevronsLeftRightEllipsisIcon,
  EthernetPortIcon,
  FastForwardIcon,
  NetworkIcon,
  NotebookTabsIcon,
  PanelLeftCloseIcon,
  PanelRightCloseIcon,
  SaveIcon,
  ServerIcon,
} from 'lucide-react';
import { useState } from 'react';
import './network.css';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/shadcn/ui/button';
import { useAsyncEffect } from '@/lib/react-utils';
import { client } from '@/trpc-client';
import { makeDefaultNetworkDefinition, NetworkDefinition } from '@/models';
import { useToast } from '@/components/shadcn/ui/use-toast';

const forwardModes = {
  nat: 'NAT',
  bridge: 'Bridge',
  hostdev: 'Host',
  passthrough: 'Passthrough',
  private: 'Private',
  route: 'Route',
  open: 'Open',
} as const;
type ForwardMode = keyof typeof forwardModes;

type DeepPartialNetworkDefinition = Parameters<
  typeof client.vm.setNetworkDefinition.mutate
>[0];

export default function Network() {
  // const [forwardMode, setForwardMode] = useState<
  //   'nat' | 'bridge' | 'hostdev' | 'passthrough' | 'private' | 'route' | 'open'
  // >('bridge');
  const { id: rawId } = useParams();
  const [applying, setApplying] = useState(false);
  const [interfaces, setInterfaces] = useState<
    {
      name: string;
      alternatives: string[];
    }[]
  >([]);
  const [networkDefinition, setNetworkDefinition] = useState<NetworkDefinition>(
    makeDefaultNetworkDefinition()
  );
  const navigate = useNavigate();
  const { toast } = useToast();
  useAsyncEffect(async function () {
    const networkDefinition = client.vm.getNetworkDefinition.query({
      uuid: rawId,
    });
    const networkInterfaces = await client.system.getNetworkInterfaces.query();
    setInterfaces(
      networkInterfaces
        .filter((x) => x.linkType === 'ether')
        .filter(
          (x) => !/^(docker\d+|br-[\w\d]+|veth[\w\d]+)$/.test(x.ifname ?? '')
        )
        .sort((a, b) => (a.ifindex ?? Infinity) - (b.ifindex ?? Infinity))
        .map((x) => ({ name: x.ifname ?? '', alternatives: [] }))
    );
    try {
      const nd = await networkDefinition;
      console.log(nd);
      if (!nd) throw new Error('NetworkDefinition is null');
      setNetworkDefinition(nd);
    } catch {}
  }, []);
  const editing = rawId != '0';
  return (
    <StandardLayout>
      <div className="mb-4 flex items-center justify-between">
        <Link to="/network">
          <Button variant="link">Back</Button>
        </Link>
        <Button variant="ghost" onClick={save} disabled={applying}>
          <SaveIcon />
        </Button>
      </div>
      <div className="max-w-[1200px] rounded-lg bg-gray-900 p-4 pt-8">
        <div className="edit-network">
          <div className="float-left flex max-w-96 flex-col space-y-8">
            <div className="flex items-center">
              <label htmlFor="name" className="mr-4 w-44 text-right">
                Name
              </label>
              <Input
                id="name"
                value={networkDefinition.name}
                onChange={(evt) => {
                  setNetworkDefinition({
                    ...networkDefinition,
                    name: evt.target.value,
                  });
                }}
              />
            </div>
            <div className="flex items-center">
              <label className="mr-4 w-44 text-right" htmlFor="forward-mode">
                Forward Mode
              </label>
              <Select
                value={networkDefinition.forward.mode}
                onValueChange={(val) => {
                  setNetworkDefinition({
                    ...networkDefinition,
                    forward: {
                      ...networkDefinition.forward,
                      mode: val as ForwardMode,
                    },
                  });
                }}
              >
                <SelectTrigger id="forward-mode">
                  <SelectValue placeholder="Select Mode" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(forwardModes).map(([key, value]) => (
                    <SelectItem value={key} key={key}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {networkDefinition.forward.mode === 'bridge' && (
              <div className="flex items-center">
                <label htmlFor="bridge" className="mr-4 w-44 text-right">
                  Bridge
                </label>
                <Input
                  id="bridge"
                  value={networkDefinition.bridge?.name ?? ''}
                  onChange={(evt) =>
                    setNetworkDefinition({
                      ...networkDefinition,
                      bridge: {
                        ...networkDefinition.bridge,
                        name: evt.target.value,
                      },
                    })
                  }
                />
              </div>
            )}

            {/*(networkDefinition.forward.mode === 'nat' ||
              networkDefinition.forward.mode === 'route') && (
              <>
                <div className="flex items-center">
                  <label htmlFor="ip" className="mr-4 w-44 text-right">
                    IP
                  </label>
                  <div className="flex w-full items-center space-x-1">
                    <Input
                      id="ip"
                      value={getIpFromForward(networkDefinition.forward)}
                    />
                    <span>/</span>
                    <Input
                      id="sm"
                      type="number"
                      min="0"
                      max="32"
                      className="w-16"
                    />
                  </div>
                </div>
                <div className="flex flex-col space-y-2">
                  <div className="flex items-center">
                    <label
                      htmlFor="dhcp-start"
                      className="mr-4 w-44 text-right"
                    >
                      DHCP start IP
                    </label>
                    <Input id="dhcp-start" />
                  </div>
                  <div className="flex items-center">
                    <label htmlFor="dhcp-end" className="mr-4 w-44 text-right">
                      DHCP end IP
                    </label>
                    <Input id="dhcp-end" />
                  </div>
                </div>
              </>
            )*/}
            <div className="flex items-center">
              <label htmlFor="mac-address" className="mr-4 w-44 text-right">
                MAC
              </label>
              <Input id="mac-address" />
            </div>
            {networkDefinition.forward.mode == 'bridge' ||
            networkDefinition.forward.mode == 'passthrough' ||
            networkDefinition.forward.mode == 'private' ||
            networkDefinition.forward.mode == 'vepa' ? (
              <div className="flex items-center">
                <label className="mr-4 w-44 text-right">Interfaces</label>
                <div
                  className="w-full space-y-2 rounded-md border border-solid border-input px-4 py-1"
                  id="interfaces"
                >
                  {interfaces.map((nic) => (
                    <div className="flex items-center space-x-4" key={nic.name}>
                      <Checkbox
                        id={nic.name}
                        onCheckedChange={(checked) => {
                          const forward = networkDefinition.forward;
                          if (
                            forward.mode != 'bridge' &&
                            forward.mode != 'passthrough' &&
                            forward.mode != 'private' &&
                            forward.mode != 'vepa'
                          )
                            return;

                          const newIFaces = new Set<string>(
                            forward.interfaces ?? []
                          );
                          if (checked) newIFaces.add(nic.name);
                          else newIFaces.delete(nic.name);
                          setNetworkDefinition({
                            ...networkDefinition,
                            forward: {
                              ...forward,
                              interfaces: [...newIFaces],
                            },
                          });
                        }}
                        checked={
                          (
                            ('interfaces' in networkDefinition.forward &&
                              networkDefinition.forward.interfaces) ||
                            []
                          ).indexOf(nic.name) >= 0
                        }
                      />{' '}
                      <label htmlFor={nic.name} className="inline-block w-full">
                        <span>{nic.name}</span>
                        <span></span>
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              ''
            )}
          </div>

          <div className="flex flex-col items-center px-28 text-gray-600 max-[1000px]:hidden">
            <div className="description-name hidden">
              <ChevronsLeftRightEllipsisIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Short and unique name for the network containing only
                alphanumeric characters.
              </div>
            </div>
            <div className="description-forward-mode hidden">
              <FastForwardIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Defines how a virtual network is provided connectivity to the
                physical LAN.
              </div>
            </div>
            <div className="description-bridge hidden">
              <CableIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Network bridge to which the virtual network is connected.
              </div>
            </div>
            <div className="hidden">
              <ServerIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                DHCP settings for the virtual network.
              </div>
            </div>
            <div className="description-ip hidden">
              <NotebookTabsIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                IP address for the virtual network.
              </div>
            </div>
            <div className="description-sm hidden">
              <NotebookTabsIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Subnet mask of the IP for the virtual network.
              </div>
            </div>
            <div className="description-mac-address hidden">
              <NotebookTabsIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Mac address of the virtual network switch.
              </div>
            </div>
            <div className="description-interfaces hidden">
              <EthernetPortIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Interfaces connected to this virtual network.
              </div>
            </div>
            <div className="description-network hidden">
              <NetworkIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                {editing ? 'Edit network ' + rawId : 'Create a new network'}
              </div>
            </div>
            <div className="description-dhcp-start hidden">
              <PanelRightCloseIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                First IP address to be assigned by DHCP.
              </div>
            </div>
            <div className="description-dhcp-end hidden">
              <PanelLeftCloseIcon className="h-52 w-full" />
              <div className="w-full text-center text-xl">
                Last IP address to be assigned by DHCP.
              </div>
            </div>
          </div>
          <div className="clear-both"></div>
        </div>
        <div className="mt-4 text-right">
          <Button onClick={save} disabled={applying}>
            {editing ? 'Edit Network' : 'Create Network'}
          </Button>
        </div>
      </div>
    </StandardLayout>
  );

  // function getIpFromForward(forward: NetworkDefinition['forward']) {
  //   if (forward.mode === 'bridge') return;
  //   if (forward.mode === 'hostdev') return;
  //   if (forward.mode === 'open') return;
  //   if (forward.mode === 'passthrough') return;
  //   if (forward.mode === 'private') return;
  //   if (forward.mode === 'route') return;
  //   if (forward.mode === 'vepa') return;
  //   //only nat has dhcp? why none has ip?
  //   if (forward.mode === 'nat') return;
  // }

  async function save() {
    setApplying(true);
    try {
      const data: DeepPartialNetworkDefinition =
        structuredClone(networkDefinition);
      if (data.uuid === '') delete data.uuid;
      if (data.title === '') delete data.title;
      if (data.bridge?.name === '') delete data.bridge.name;
      if (data.description === '') delete data.description;

      const uuid = await client.vm.setNetworkDefinition.mutate(data);
      navigate('/network/edit/' + encodeURIComponent(uuid));
    } catch (exc) {
      const errorMessage =
        ((exc as any)?.shape?.message ?? JSON.stringify(exc)) + '';
      toast({
        variant: 'destructive',
        title: 'Could not save network',
        description: errorMessage,
        duration: 10000,
      });
    } finally {
      setApplying(false);
    }
  }
}
