import StandardLayout from '@/components/layout/standard-layout';
import { useAsyncEffect, useInterval } from '@/lib/react-utils';
import { client } from '@/trpc-client';
import { useState } from 'react';
import { EChart } from '@/components/echarts/echart';
import { Card } from '@/components/shadcn/ui/card';
import { Gauge } from '@/components/echarts/gauge';
import moment from 'moment';
import bytes from 'bytes-iec';
import {
  AlertCircleIcon,
  CpuIcon,
  MemoryStickIcon,
  PackageCheckIcon,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';

export default function Dashboard() {
  const [virshAvailable, setVirshAvailable] = useState<boolean | null>(null);
  const [totalCpuUsage, setTotalCpuUsage] = useState(0);
  const [totalMemoryUsage, setTotalMemoryUsage] = useState(0);
  const [maxMemory, setMaxMemory] = useState(1);
  const [cpuHistory, setCpuHistory] = useState([
    [new Date().toISOString(), 0, 0],
  ]);
  useInterval(
    async (_) => {
      const historyEmpty = cpuHistory.length == 1;
      const cpuHistoryRes = await client.system.getCpuUsage.query({
        amount: historyEmpty ? 60 : 1,
      });
      const cpuRes = cpuHistoryRes[0];
      const memRes = await client.system.getMemoryUsage.query();
      const cpuUsage = cpuRes.usage ?? 0;
      const maxMem = memRes.total ?? 0;
      const freeMem = memRes.available ?? 0;
      const memUsage = maxMem - freeMem;
      setTotalMemoryUsage(memUsage);
      setTotalCpuUsage(cpuUsage);
      setMaxMemory(maxMem);

      setCpuHistory((cpuHistory) => {
        const result = [
          ...cpuHistory,
          ...cpuHistoryRes.map((x) => [
            new Date(x.time).toISOString(),
            x.usage,
          ]),
        ];
        while (result.length > 60) result.shift();
        return result;
      });
    },
    1000,
    [virshAvailable]
  );
  useAsyncEffect(checkVirshAvailability, []);

  return (
    <StandardLayout>
      {virshAvailable === false && (
        <Alert variant="destructive" className="mb-12">
          <AlertCircleIcon className="pr-2" />
          <Button
            className="float-right mb-8 ml-4"
            onClick={async () => {
              setVirshAvailable(null);
              try {
                await client.system.installFeature.mutate({
                  feature: 'libvirt',
                });
              } catch {}
              await checkVirshAvailability();
            }}
          >
            <PackageCheckIcon className="mr-2 h-6 w-6" />
            Set Up
          </Button>
          <AlertTitle>libvirt not installed!</AlertTitle>
          <AlertDescription>
            Hyparvisor requires libvirt for many things like managing virtual
            machines. Please set up libvirt. This can be done by pressing "Set
            Up" button. Alternatively you can manually install libvirt. More
            information about manual configuration can be found in our
            documentation.
          </AlertDescription>
        </Alert>
      )}

      <Card className="relative m-3 inline-flex w-fit flex-row overflow-hidden">
        <CpuIcon className="absolute -left-5 -top-5 z-0 h-40 w-40 -rotate-12 opacity-[0.02]" />
        <Gauge
          className="m-5 h-36 w-36"
          name="CPU"
          value={totalCpuUsage}
          formatter={(x) => x + '%'}
        />
        <EChart
          className="my-5 mr-5 h-36 w-80"
          option={{
            animation: false,
            grid: {
              left: '40',
              right: '10',
              bottom: '10',
              top: '10',
              containLabel: false,
            },
            xAxis: {
              type: 'time',
              axisLabel: { show: false },
            },
            yAxis: {
              type: 'value',
              show: true,
              axisLabel: { show: true, formatter: (x) => x + '%' },
              splitLine: {
                lineStyle: { color: 'rgba(128,128,128,0.25)' },
              },
              min: 0,
              max: 100,
            },
            series: [
              {
                type: 'line',
                areaStyle: {},
                showSymbol: false,
              },
            ],
            dataset: {
              source: cpuHistory,
            },
            tooltip: {
              trigger: 'axis',
              formatter: (x) => {
                console.log(x);
                const date = (x as any)?.[0]?.value?.[0];
                const perc = (x as any)?.[0]?.value?.[1];
                return moment(date).format('LTS') + '<br />' + perc + '%';
              },
            },
          }}
        />
      </Card>
      <Card className="relative m-3 inline-flex w-fit flex-row overflow-hidden">
        <MemoryStickIcon className="absolute -left-5 -top-5 z-0 h-40 w-40 -rotate-12 opacity-[0.02]" />
        <Gauge
          className="m-5 h-36 w-36"
          name="Memory"
          value={totalMemoryUsage}
          formatter={(x) =>
            bytes.format(x, { mode: 'binary', unitSeparator: ' ' }) ?? '0 B'
          }
          max={maxMemory}
        />
      </Card>
    </StandardLayout>
  );

  async function checkVirshAvailability() {
    const res = await client.system.isCommandAvailable.query({
      data: JSON.stringify(['virsh']),
    });
    setVirshAvailable(res[0]);
  }
}
