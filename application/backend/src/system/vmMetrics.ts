import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Measurements of the running VMs for the dashboard, from virsh domstats
// every INTERVAL, an hour kept in memory per VM.

const INTERVAL = 5 * 1000;
const KEEP = (60 * 60 * 1000) / INTERVAL;

export const vmSample = z.object({
  time: z.number(),
  // Percent of the vCPUs of the VM.
  cpu: z.number(),
  // Bytes of memory the VM takes on the host.
  memory: z.number(),
  // Bytes per second over all disks and all network cards of the VM.
  diskRead: z.number(),
  diskWrite: z.number(),
  netRx: z.number(),
  netTx: z.number(),
});
export type VmSample = z.infer<typeof vmSample>;

type Stats = Map<string, Map<string, number>>;

// "Domain: 'name'" followed by "  key=value" lines, numbers only.
export function parseDomstats(text: string): Stats {
  const result: Stats = new Map();
  let current: Map<string, number> | null = null;
  for (const line of text.split('\n')) {
    const domain = /^Domain: '(.*)'$/.exec(line.trim());
    if (domain) {
      current = new Map();
      result.set(domain[1], current);
      continue;
    }
    const pair = /^\s+([\w.]+)=(-?\d+(?:\.\d+)?)$/.exec(line);
    if (current && pair) current.set(pair[1], +pair[2]);
  }
  return result;
}

// The sum of all keys like block.<n>.<field>.
function sum(stats: Map<string, number>, prefix: string, field: string) {
  let total = 0;
  for (const [key, value] of stats)
    if (key.startsWith(prefix + '.') && key.endsWith('.' + field))
      total += value;
  return total;
}

// One sample of a VM from two readings, seconds apart.
export function vmSampleOf(
  before: Map<string, number>,
  after: Map<string, number>,
  seconds: number,
  time: number
): VmSample {
  const rate = (prefix: string, field: string) =>
    Math.max(
      0,
      (sum(after, prefix, field) - sum(before, prefix, field)) / seconds
    );
  const vcpus = after.get('vcpu.current') || 1;
  const cpuNs = (after.get('cpu.time') ?? 0) - (before.get('cpu.time') ?? 0);
  return {
    time,
    cpu:
      Math.round(
        Math.min(100, Math.max(0, cpuNs / (seconds * 1e9 * vcpus)) * 100) * 10
      ) / 10,
    memory:
      (after.get('balloon.rss') ?? after.get('balloon.current') ?? 0) * 1024,
    diskRead: Math.round(rate('block', 'rd.bytes')),
    diskWrite: Math.round(rate('block', 'wr.bytes')),
    netRx: Math.round(rate('net', 'rx.bytes')),
    netTx: Math.round(rate('net', 'tx.bytes')),
  };
}

const history = new Map<string, VmSample[]>();
let last: { time: number; stats: Stats } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function sample() {
  const { stdout } = await execFileAsync('virsh', [
    'domstats',
    '--list-running',
    '--cpu-total',
    '--balloon',
    '--vcpu',
    '--interface',
    '--block',
  ]);
  const stats = parseDomstats(stdout);
  const now = Date.now();
  const previous = last;
  last = { time: now, stats };
  if (!previous) return;
  const seconds = (now - previous.time) / 1000;
  for (const [name, after] of stats) {
    const before = previous.stats.get(name);
    if (!before) continue;
    const samples = history.get(name) ?? [];
    samples.push(vmSampleOf(before, after, seconds, now));
    if (samples.length > KEEP) samples.splice(0, samples.length - KEEP);
    history.set(name, samples);
  }
  // A VM that is off gets a new history when it starts again.
  for (const name of history.keys()) if (!stats.has(name)) history.delete(name);
}

export function startVmMetrics() {
  if (timer) return;
  sample().catch(() => {});
  timer = setInterval(() => sample().catch(() => {}), INTERVAL);
}

// The samples of the given VMs after `since`.
export function getVmMetrics(names: string[], since = 0) {
  return Object.fromEntries(
    names.map((name) => [
      name,
      (history.get(name) ?? []).filter((x) => x.time > since),
    ])
  );
}
