import StandardLayout from '@/components/layout/standard-layout';
import { useAsyncEffect } from '@/lib/react-utils';
import { client } from '@/trpc-client';
import { useState } from 'react';
import { AlertCircleIcon, PackageCheckIcon } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';
import { HostHead } from '@/components/dashboard/host-head';
import { CpuTile, MemoryTile } from '@/components/dashboard/cpu-memory';
import { DisksTile, NetworkTile } from '@/components/dashboard/network-disks';
import { PinnedVms } from '@/components/dashboard/pinned-vms';
import { AppUpdatesCard } from '@/components/dashboard/app-updates';
import {
  AllocationTile,
  TodayTile,
} from '@/components/dashboard/allocation-today';
import { useHostMetrics } from '@/lib/host-metrics';
import { ColorMenu } from '@/components/dashboard/color-menu';
import { useDashboardColors } from '@/lib/dashboard-colors';
import type { CSSProperties } from 'react';
import '@/components/dashboard/dashboard.css';

// The host at a glance: its state and what needs to be done, its load, and
// the VMs that matter most.
export default function Dashboard() {
  const [virshAvailable, setVirshAvailable] = useState<boolean | null>(null);
  const metrics = useHostMetrics();
  const colors = useDashboardColors((x) => x.colors);

  useAsyncEffect(async () => {
    setVirshAvailable(
      await client.system.isCommandAvailable.query({ command: 'virsh' })
    );
  }, []);

  return (
    <StandardLayout>
      {virshAvailable === false && (
        <Alert variant="destructive" className="mb-12">
          <AlertCircleIcon className="pr-2" />
          <a href="/system/features#recommended">
            <Button className="float-right mb-8 ml-4">
              <PackageCheckIcon className="mr-2 h-6 w-6" />
              Set Up
            </Button>
          </a>
          <AlertTitle>libvirt not installed!</AlertTitle>
          <AlertDescription>
            Hyparvisor requires libvirt for many things like managing virtual
            machines. Please set up libvirt or install the recommended feature
            package.
          </AlertDescription>
        </Alert>
      )}
      <div
        className="dash"
        style={
          {
            '--cpu': colors.cpu,
            '--ram': colors.ram,
            '--net': colors.net,
            '--disk': colors.disk,
          } as CSSProperties
        }
      >
        <div className="-mt-2 mb-2 flex justify-end">
          <ColorMenu />
        </div>
        <div className="dash-grid">
          <HostHead />
          <AppUpdatesCard />
          <CpuTile metrics={metrics} />
          <MemoryTile metrics={metrics} />
          <NetworkTile metrics={metrics} />
          <DisksTile metrics={metrics} />
          <PinnedVms />
          <AllocationTile metrics={metrics} />
          <TodayTile />
        </div>
      </div>
    </StandardLayout>
  );
}
