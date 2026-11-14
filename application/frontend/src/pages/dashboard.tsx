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
  ServerIcon,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';

const cpuHistoryLength = 60;
export default function Dashboard() {
  const [virshAvailable, setVirshAvailable] = useState<boolean | null>(null);
  const [totalCpuUsage, setTotalCpuUsage] = useState(0);
  const [totalMemoryUsage, setTotalMemoryUsage] = useState(0);
  const [maxMemory, setMaxMemory] = useState(1);
  const [cpuHistory, setCpuHistory] = useState([
    ['1970-01-01T00:00:00.0', 0, 0],
  ]);
  const [serverName, setServerName] = useState('Loading...');
  const [cpuName, setCpuName] = useState('...');
  const [ips, setIps] = useState<string[]>([]);
  const [sysMem, setSysMem] = useState(0);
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
        if (historyEmpty && result.length < cpuHistoryLength) result.shift();
        while (result.length > cpuHistoryLength) result.shift();
        return result;
      });
    },
    1000,
    [virshAvailable]
  );
  useAsyncEffect(async () => {
    try {
      const hostInfo = await client.system.getHostInfo.query();
      setServerName(hostInfo.hostname);
      setCpuName(hostInfo.cpuModel);
      setSysMem(hostInfo.totalMemory);
      setIps(hostInfo.ips);
    } catch {}
    await checkVirshAvailability();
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
      <Card className="relative m-3 inline-flex w-fit flex-row overflow-hidden">
        <ServerIcon className="absolute -left-5 -top-5 z-0 h-40 w-40 -rotate-12 opacity-[0.02] m-5" />
        <div className="h-36 my-5"></div>
        <div className="min-w-40 m-5">
          <h1 className="text-xl mb-2.5">{serverName}</h1>
          <p className="text-sm mb-2">{cpuName}</p>
          <p className="text-sm mb-2">
            {bytes.format(sysMem || maxMemory, {
              mode: 'binary',
              unitSeparator: ' ',
            }) ?? '0 B'}
          </p>
          <p className="mb-1 text-xs text-muted-foreground">IP addresses</p>
          {ips.length > 0 ? (
            <ul className="space-y-1 text-sm">
              {[...ips]
                .sort((a, b) => +a.includes(':') - +b.includes(':'))
                .map((ip) => (
                  <li key={ip} className="flex items-center gap-2">
                    <span className="w-9 shrink-0 rounded bg-muted px-1 text-center text-[10px] font-medium text-muted-foreground">
                      {ip.includes(':') ? 'IPv6' : 'IPv4'}
                    </span>
                    <span className="break-all font-mono text-xs">{ip}</span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">None</p>
          )}
        </div>
      </Card>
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
      command: 'virsh',
    });
    setVirshAvailable(res);
  }
}
