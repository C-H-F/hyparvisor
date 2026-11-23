import { z } from 'zod';
import { readFile, readdir } from 'node:fs/promises';
import os from 'node:os';

// Measurements of the host for the dashboard, taken every INTERVAL and kept
// for an hour in memory. They start over with the service.

export const INTERVAL = 5 * 1000;
const KEEP = (60 * 60 * 1000) / INTERVAL;

export const hostSample = z.object({
  time: z.number(),
  // Percent of all threads.
  cpu: z.number(),
  // Bytes: in use (without cache), cache and buffers, used by running VMs.
  memUsed: z.number(),
  memCache: z.number(),
  memVms: z.number(),
});
export type HostSample = z.infer<typeof hostSample>;

export const hostMetrics = z.object({
  interval: z.number(),
  memTotal: z.number(),
  // Load average of 1, 5 and 15 minutes.
  load: z.number().array(),
  // Percent per thread, of the last sample.
  threads: z.number().array(),
  samples: hostSample.array(),
});
export type HostMetrics = z.infer<typeof hostMetrics>;

// Busy and total jiffies of "cpu" and each "cpuN" line of /proc/stat.
export function parseProcStat(text: string) {
  const result: { busy: number; total: number }[] = [];
  for (const line of text.split('\n')) {
    if (!/^cpu\d* /.test(line)) continue;
    const values = line.trim().split(/\s+/).slice(1).map(Number);
    // user nice system idle iowait irq softirq steal; guests are in user.
    const total = values.slice(0, 8).reduce((a, b) => a + b, 0);
    const idle = values[3] + (values[4] ?? 0);
    result.push({ busy: total - idle, total });
  }
  return result;
}

// Percent busy between two readings of parseProcStat, total first.
export function cpuPercents(
  before: { busy: number; total: number }[],
  after: { busy: number; total: number }[]
) {
  return after.map((x, i) => {
    const total = x.total - (before[i]?.total ?? 0);
    const busy = x.busy - (before[i]?.busy ?? 0);
    if (total <= 0) return 0;
    return (
      Math.round(Math.min(100, Math.max(0, (busy / total) * 100)) * 10) / 10
    );
  });
}

// Bytes of /proc/meminfo.
export function parseMeminfo(text: string) {
  const kb = (key: string) =>
    +(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0) * 1024;
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  const cache = kb('Buffers') + kb('Cached') + kb('SReclaimable');
  return { total, used: Math.max(0, total - available), cache };
}

// The memory QEMU processes take, which is what the running VMs use.
async function vmMemory() {
  let sum = 0;
  for (const pid of await readdir('/proc').catch(() => [])) {
    if (!/^\d+$/.test(pid)) continue;
    const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(
      () => ''
    );
    if (!/^Name:\s+qemu-system/m.test(status)) continue;
    sum += +(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0) * 1024;
  }
  return sum;
}

const samples: HostSample[] = [];
let threads: number[] = [];
let lastStat: { busy: number; total: number }[] | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function sample() {
  const stat = parseProcStat(await readFile('/proc/stat', 'utf8'));
  const mem = parseMeminfo(await readFile('/proc/meminfo', 'utf8'));
  const before = lastStat;
  lastStat = stat;
  if (!before) return;
  const percents = cpuPercents(before, stat);
  threads = percents.slice(1);
  samples.push({
    time: Date.now(),
    cpu: percents[0] ?? 0,
    memUsed: mem.used,
    memCache: mem.cache,
    memVms: Math.min(mem.used, await vmMemory()),
  });
  if (samples.length > KEEP) samples.splice(0, samples.length - KEEP);
}

export function startHostMetrics() {
  if (timer) return;
  sample().catch(() => {});
  timer = setInterval(() => sample().catch(() => {}), INTERVAL);
}

// The samples after `since` (all of the last hour without it).
export function getHostMetrics(since = 0): HostMetrics {
  return {
    interval: INTERVAL,
    memTotal: os.totalmem(),
    load: os.loadavg().map((x) => Math.round(x * 100) / 100),
    threads,
    samples: samples.filter((x) => x.time > since),
  };
}
