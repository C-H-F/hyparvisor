import type { HostMetrics } from '@/lib/host-metrics';
import { client } from '@/trpc-client';
import bytes from 'bytes-iec';
import { ArrowDownUp, Database } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { historyLabel } from './cpu-memory';
import { BigValue, MetricTile } from './metric-tile';
import { Spark } from './spark';

type Drive = Awaited<ReturnType<typeof client.system.listDrives.query>>[number];
type StorageInfo = Awaited<
  ReturnType<typeof client.system.getStorageInfo.query>
>;

// "42.1" Mbit/s, "980" kbit/s
function bits(bytesPerSecond: number) {
  const value = bytesPerSecond * 8;
  if (value >= 1e9) return { value: (value / 1e9).toFixed(2), unit: 'Gbit/s' };
  if (value >= 1e6) return { value: (value / 1e6).toFixed(1), unit: 'Mbit/s' };
  return { value: (value / 1e3).toFixed(0), unit: 'kbit/s' };
}
const bitsText = (x: number) => {
  const { value, unit } = bits(x);
  return `${value} ${unit}`;
};
const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });
const perSecond = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 0 }) +
  '/s';

// Traffic through the physical network cards: what goes in and out of the
// host, the VMs included.
export function NetworkTile({ metrics }: { metrics: HostMetrics | null }) {
  const samples = metrics?.samples ?? [];
  const last = samples.at(-1);
  const rx = bits(last?.netRx ?? 0);
  const tx = bits(last?.netTx ?? 0);
  // Both histories on one scale.
  const max = Math.max(1, ...samples.flatMap((x) => [x.netRx, x.netTx]));
  return (
    <MetricTile
      measurement="net"
      icon={<ArrowDownUp className="h-3.5 w-3.5" />}
      title="Network"
      aside={historyLabel(metrics)}
    >
      <div className="flex flex-wrap gap-6">
        <div>
          <p className="dash-label mb-1">In</p>
          <BigValue value={last ? rx.value : '…'} unit={rx.unit} />
        </div>
        <div className="opacity-80">
          <p className="dash-label mb-1">Out</p>
          <BigValue value={last ? tx.value : '…'} unit={tx.unit} />
        </div>
      </div>
      <div className="relative">
        <Spark
          values={samples.map((x) => x.netRx)}
          max={max}
          color="var(--net)"
          label={`Traffic, ${historyLabel(metrics)}: in as area, out as dashed line`}
        />
        <Spark
          className="absolute inset-0"
          values={samples.map((x) => x.netTx)}
          max={max}
          color="var(--net)"
          area={false}
          dashed
        />
      </div>
      {metrics && metrics.adapters.length > 0 && (
        <ul className="dash-list">
          {metrics.adapters.map((x) => (
            <li key={x.name}>
              <span
                className={x.up ? 'dash-dot' : 'dash-ring'}
                style={{ color: x.up ? 'var(--ok)' : 'var(--dash-mute)' }}
                aria-label={x.up ? 'connected' : 'not connected'}
              />
              <span className="dash-mono truncate">{x.name}</span>
              <span className="dash-label dash-mono">
                {x.up ? `↓ ${bitsText(x.rx)} ↑ ${bitsText(x.tx)}` : 'no link'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </MetricTile>
  );
}

type DriveRow = {
  key: string;
  name: string;
  // Bytes, of the file systems Hyparvisor knows on the drive.
  space: { total: number; free: number } | null;
  size: number;
  disk: string;
};

// What is known about the space on a drive: the storage, or its mounted
// volumes.
function rowsOf(drives: Drive[], storage: StorageInfo | null): DriveRow[] {
  return drives.map((drive) => {
    const volumes = drive.volumes.filter((x) => x.space);
    const space =
      drive.holdsStorage && storage?.space
        ? storage.space
        : volumes.length
          ? {
              total: volumes.reduce((a, b) => a + b.space!.total, 0),
              free: volumes.reduce((a, b) => a + b.space!.free, 0),
            }
          : null;
    return {
      key: drive.path,
      name:
        (drive.model ?? drive.path) + (drive.holdsStorage ? ' · storage' : ''),
      space,
      size: drive.size,
      disk: drive.path.replace(/^\/dev\//, ''),
    };
  });
}

// The drives: how full they are, how much they read and write, and how
// busy they are. A slow hard disk can be busy all the time at a few MB/s,
// which slows down every VM on it.
export function DisksTile({ metrics }: { metrics: HostMetrics | null }) {
  const [drives, setDrives] = useState<Drive[] | null>(null);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  useEffect(() => {
    client.system.listDrives.query().then(setDrives, () => setDrives([]));
    client.system.getStorageInfo.query().then(setStorage, () => {});
  }, []);
  const samples = metrics?.samples ?? [];
  const last = samples.at(-1);
  const rows = rowsOf(drives ?? [], storage);
  const used = storage?.space ? storage.space.total - storage.space.free : null;

  return (
    <MetricTile
      measurement="disk"
      icon={<Database className="h-3.5 w-3.5" />}
      title="Disks"
      aside="space · busy · read/write"
    >
      <div className="dash-row">
        <BigValue
          value={
            used !== null
              ? (size(used) ?? '').split(' ')[0]
              : storage
                ? '–'
                : '…'
          }
          unit={
            used !== null
              ? (size(used) ?? '').split(' ')[1] + ' used'
              : storage
                ? 'no storage'
                : undefined
          }
        />
        {storage?.space && (
          <Link to="/storage" className="dash-label hover:underline">
            storage · {size(storage.space.free)} free
          </Link>
        )}
      </div>
      <div className="flex flex-col">
        {rows.map((row) => {
          const io = samples.map(
            (x) => x.disks.find((d) => d.name === row.disk) ?? null
          );
          const now = last?.disks.find((d) => d.name === row.disk);
          const max = Math.max(
            1,
            ...io.flatMap((x) => (x ? [x.read, x.write] : []))
          );
          const percent = row.space
            ? Math.round(
                ((row.space.total - row.space.free) / row.space.total) * 100
              )
            : null;
          const full = percent !== null && percent >= 90;
          return (
            <div key={row.key} className="dash-drive">
              <div className="dash-row">
                <span className="truncate font-medium">{row.name}</span>
                <span className="dash-label dash-mono">
                  {row.space
                    ? `${size(row.space.total - row.space.free)} / ${size(row.space.total)}`
                    : size(row.size)}
                </span>
              </div>
              {percent !== null && (
                <div className="flex items-center gap-2.5">
                  <div className="dash-bar flex-1">
                    <span
                      style={{
                        width: `${percent}%`,
                        background: full ? 'var(--warn)' : 'var(--disk)',
                      }}
                    />
                  </div>
                  <span
                    className="dash-mono text-xs"
                    style={{ color: full ? 'var(--warn)' : 'var(--dash-mute)' }}
                  >
                    {percent} %
                  </span>
                </div>
              )}
              <div className="dash-io">
                <div className="relative">
                  <Spark
                    values={io.map((x) => x?.read ?? 0)}
                    max={max}
                    height={26}
                    color="var(--disk)"
                    label={`${row.name}: read as area, written as dashed line`}
                  />
                  <Spark
                    className="absolute inset-0"
                    values={io.map((x) => x?.write ?? 0)}
                    max={max}
                    height={26}
                    color="var(--disk-ink)"
                    area={false}
                    dashed
                  />
                </div>
                <span className="dash-label dash-mono text-right">
                  {now
                    ? `R ${perSecond(now.read)} · W ${perSecond(now.write)}`
                    : '…'}
                  <br />
                  <span
                    style={{
                      color: (now?.busy ?? 0) >= 70 ? 'var(--warn)' : undefined,
                    }}
                  >
                    busy {now?.busy ?? 0} %
                  </span>
                </span>
              </div>
            </div>
          );
        })}
        {drives?.length === 0 && <p className="dash-label">No drives found.</p>}
      </div>
    </MetricTile>
  );
}
