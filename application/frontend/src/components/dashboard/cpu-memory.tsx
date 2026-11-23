import type { HostMetrics } from '@/lib/host-metrics';
import bytes from 'bytes-iec';
import { Cpu, MemoryStick } from 'lucide-react';
import { BigValue, MetricTile } from './metric-tile';
import { History } from './history';

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});
const gib = (x: number) => (x / 1024 ** 3).toFixed(1);
const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

// How long the history reaches back: an hour once the service runs that
// long, until then the time since it started. The history always fills the
// width.
export function historyLabel(metrics: HostMetrics | null) {
  const samples = metrics?.samples ?? [];
  if (samples.length < 2) return 'measuring…';
  const minutes = Math.round((samples.at(-1)!.time - samples[0].time) / 60000);
  if (minutes >= 59) return 'last hour';
  return minutes < 1 ? 'last minute' : `last ${minutes} min`;
}

export function CpuTile({ metrics }: { metrics: HostMetrics | null }) {
  const samples = metrics?.samples ?? [];
  const last = samples.at(-1);
  const peak = samples.reduce<(typeof samples)[number] | null>(
    (a, b) => (!a || b.cpu > a.cpu ? b : a),
    null
  );
  return (
    <MetricTile
      measurement="cpu"
      icon={<Cpu className="h-3.5 w-3.5" />}
      title="CPU"
      aside={historyLabel(metrics)}
    >
      <div className="dash-row">
        <BigValue value={last ? Math.round(last.cpu) : '…'} unit="%" />
        {metrics && (
          <span className="dash-label dash-mono">
            load {metrics.load.join(' · ')}
          </span>
        )}
      </div>
      <History
        series={[
          {
            name: 'CPU',
            values: samples.map((x) => x.cpu),
            color: 'var(--cpu)',
          },
        ]}
        times={samples.map((x) => x.time)}
        max={100}
        format={(x) => `${Math.round(x)} %`}
        label={
          peak
            ? `CPU use, ${historyLabel(metrics)}, peak ${Math.round(peak.cpu)} percent`
            : 'CPU use'
        }
      />
      {metrics && metrics.threads.length > 0 && (
        <div
          className="dash-threads"
          role="img"
          aria-label={`Use per thread: ${metrics.threads.map((x) => Math.round(x) + ' %').join(', ')}`}
        >
          {metrics.threads.map((x, i) => (
            <span key={i} style={{ height: `${Math.max(x, 3)}%` }} />
          ))}
        </div>
      )}
      <div className="dash-row dash-label">
        <span>
          {metrics ? `${metrics.threads.length} threads now` : 'Measuring…'}
        </span>
        {peak && (
          <span>
            peak {Math.round(peak.cpu)} % at {timeFormat.format(peak.time)}
          </span>
        )}
      </div>
    </MetricTile>
  );
}

export function MemoryTile({ metrics }: { metrics: HostMetrics | null }) {
  const samples = metrics?.samples ?? [];
  const last = samples.at(-1);
  const total = metrics?.memTotal ?? 0;
  const percent = (x: number) => (total ? (x / total) * 100 : 0);
  const vms = last?.memVms ?? 0;
  const host = Math.max(0, (last?.memUsed ?? 0) - vms);
  const cache = last?.memCache ?? 0;
  const free = Math.max(0, total - (last?.memUsed ?? 0));
  return (
    <MetricTile
      measurement="ram"
      icon={<MemoryStick className="h-3.5 w-3.5" />}
      title="Memory"
      aside={total ? `of ${size(total)}` : undefined}
    >
      <div className="dash-row">
        <BigValue value={last ? gib(last.memUsed) : '…'} unit="GiB" />
        {last && (
          <span className="dash-label">{size(free)} free incl. cache</span>
        )}
      </div>
      <div
        className="dash-bar"
        style={{ height: 14 }}
        role="img"
        aria-label={`VMs ${size(vms)}, host ${size(host)}, cache ${size(cache)}`}
      >
        <span style={{ width: `${percent(vms)}%`, background: 'var(--ram)' }} />
        <span
          style={{
            width: `${percent(host)}%`,
            background: 'color-mix(in srgb, var(--ram) 55%, var(--dash-ink))',
          }}
        />
        <span
          style={{
            width: `${percent(cache)}%`,
            background: 'color-mix(in srgb, var(--ram) 30%, transparent)',
          }}
        />
      </div>
      <div className="dash-legend">
        <span>
          <i style={{ background: 'var(--ram)' }} />
          VMs {size(vms)}
        </span>
        <span>
          <i
            style={{
              background: 'color-mix(in srgb, var(--ram) 55%, var(--dash-ink))',
            }}
          />
          Host {size(host)}
        </span>
        <span>
          <i
            style={{
              background: 'color-mix(in srgb, var(--ram) 30%, transparent)',
            }}
          />
          Cache {size(cache)}
        </span>
      </div>
      <History
        series={[
          {
            name: 'In use',
            values: samples.map((x) => x.memUsed),
            color: 'var(--ram)',
          },
        ]}
        times={samples.map((x) => x.time)}
        max={total || undefined}
        format={(x) => `${gib(x)} GiB`}
        label={`Memory in use, ${historyLabel(metrics)}`}
      />
    </MetricTile>
  );
}
