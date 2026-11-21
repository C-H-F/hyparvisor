import { client } from '@/trpc-client';
import { AlertCircleIcon, InfoIcon, PackageCheckIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from './shadcn/ui/alert';
import { Button } from './shadcn/ui/button';

export type VmCommand = 'virsh' | 'osinfo-query';

// Whether the server has the command. undefined while checking, null if
// the server cannot tell.
export function useCommandAvailable(command: VmCommand) {
  const [available, setAvailable] = useState<boolean | null | undefined>();
  useEffect(() => {
    client.system.isCommandAvailable
      .query({ command })
      .then(setAvailable)
      .catch(() => setAvailable(null));
  }, [command]);
  return available;
}

const texts: Record<VmCommand, { title: string; text: string }> = {
  virsh: {
    title: 'Virtualization not set up!',
    text: `Hyparvisor uses libvirt and QEMU to run virtual machines, but the
      'virsh' command could not be found on the server. Press "Set Up" to
      install the feature package for virtual machines. Alternatively you
      can install and configure libvirt manually.`,
  },
  'osinfo-query': {
    title: 'Operating system list not available',
    text: `The list of operating systems needs the 'osinfo-query' command,
      which could not be found on the server. Press "Set Up" to install the
      full feature package for virtual machines.`,
  },
};

// Points to the feature package for virtual machines when a command it
// brings is missing. Without virsh nothing works, without osinfo-query
// only the operating system cannot be chosen.
export function VmFeatureBanner({ missing }: { missing: VmCommand }) {
  const critical = missing === 'virsh';
  const Icon = critical ? AlertCircleIcon : InfoIcon;
  return (
    <Alert variant={critical ? 'destructive' : 'default'} className="mb-12">
      <Icon className="pr-2" />
      <a href="/system/features#vm-full">
        <Button className="float-right mb-8 ml-4">
          <PackageCheckIcon className="mr-2 h-6 w-6" />
          Set Up
        </Button>
      </a>
      <AlertTitle>{texts[missing].title}</AlertTitle>
      <AlertDescription>{texts[missing].text}</AlertDescription>
    </Alert>
  );
}
