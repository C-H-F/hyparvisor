import StandardLayout from '@/components/layout/standard-layout';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';
import { Switch } from '@/components/shadcn/ui/switch';
import { useAsyncEffect } from '@/lib/react-utils';
import { Network } from '@/models';
import { client } from '@/trpc-client';
import {
  AlertCircleIcon,
  NetworkIcon,
  PackageCheckIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

export function Networks() {
  const [networks, setNetworks] = useState<Network[]>([]);
  useAsyncEffect(async () => {
    setNetworks(await client.vm.getNetworks.query());
  }, []);
  return (
    <StandardLayout>
      <div className="mb-10">
        <Link to="edit/0" className="absolute top-24">
          <Button variant="secondary">
            <PlusIcon className="mr-2 h-4 w-4" />
            <span>Add Virtual Network</span>
          </Button>
        </Link>
      </div>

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
          Hyparvisor uses Open vSwitch for network administartion. Please set up
          Open vSwitch. This can be done by pressing "Set Up" button.
          Alternatively you can manually configure Open vSwitch. More
          information about manual configuration can be found in our
          documentation.
        </AlertDescription>
      </Alert>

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
                    <Switch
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
}
