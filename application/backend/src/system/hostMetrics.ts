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
  // Bytes per second through all physical network cards.
  netRx: z.number(),
  netTx: z.number(),
  // Per whole disk: bytes per second read and written, percent of the time
  // it was busy.
  disks: z
    .object({
      name: z.string(),
      read: z.number(),
      write: z.number(),
      busy: z.number(),
    })
    .array(),
});
export type HostSample = z.infer<typeof hostSample>;

export const hostMetrics = z.object({
  interval: z.number(),
  memTotal: z.number(),
  // Load average of 1, 5 and 15 minutes.
  load: z.number().array(),
  // Percent per thread, of the last sample.
  threads: z.number().array(),
  // Bytes per second of each physical network card, of the last sample.
  adapters: z
    .object({
      name: z.string(),
      rx: z.number(),
      tx: z.number(),
      up: z.boolean(),
    })
    .array(),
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

type Counters = Map<string, number[]>;

// Received and sent bytes per interface of /proc/net/dev.
export function parseNetDev(text: string): Counters {
  const result: Counters = new Map();
  for (const line of text.split('\n').slice(2)) {
    const match = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const values = match[2].trim().split(/\s+/).map(Number);
    result.set(match[1], [values[0], values[8]]);
  }
  return result;
}

// Sectors read and written and milliseconds busy per device of
// /proc/diskstats, whole disks only.
export function parseDiskstats(text: string): Counters {
  const result: Counters = new Map();
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/);
    const name = fields[2];
    if (!name || !isWholeDisk(name)) continue;
    result.set(name, [+fields[5], +fields[9], +fields[12]]);
  }
  return result;
}

// sda, vdb, nvme0n1, mmcblk0; not partitions, loop, RAM or CD devices.
export function isWholeDisk(name: string) {
  return (
    /^(sd|vd|xvd|hd)[a-z]+$/.test(name) ||
    /^nvme\d+n\d+$/.test(name) ||
    /^mmcblk\d+$/.test(name)
  );
}

// Change per second of each counter between two readings.
export function rates(before: Counters, after: Counters, seconds: number) {
  const result = new Map<string, number[]>();
  for (const [name, values] of after) {
    const old = before.get(name);
    if (!old || seconds <= 0) continue;
    result.set(
      name,
      values.map((v, i) => Math.max(0, (v - old[i]) / seconds))
    );
  }
  return result;
}

// Physical network cards: those with a device behind them.
async function physicalCards() {
  const names = await readdir('/sys/class/net').catch(() => [] as string[]);
  const result: { name: string; up: boolean }[] = [];
  for (const name of names) {
    const device = await readdir(`/sys/class/net/${name}/device`).then(
      () => true,
      () => false
    );
    if (!device) continue;
    const state = await readFile(
      `/sys/class/net/${name}/operstate`,
      'utf8'
    ).catch(() => '');
    result.push({ name, up: state.trim() === 'up' });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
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
let adapters: HostMetrics['adapters'] = [];
let lastStat: { busy: number; total: number }[] | null = null;
let last: { time: number; net: Counters; disks: Counters } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function sample() {
  const stat = parseProcStat(await readFile('/proc/stat', 'utf8'));
  const mem = parseMeminfo(await readFile('/proc/meminfo', 'utf8'));
  const net = parseNetDev(await readFile('/proc/net/dev', 'utf8'));
  const disks = parseDiskstats(
    await readFile('/proc/diskstats', 'utf8').catch(() => '')
  );
  const now = Date.now();
  const before = lastStat;
  const previous = last;
  lastStat = stat;
  last = { time: now, net, disks };
  if (!before || !previous) return;
  const seconds = (now - previous.time) / 1000;
  const netRates = rates(previous.net, net, seconds);
  const diskRates = rates(previous.disks, disks, seconds);
  const cards = await physicalCards();
  adapters = cards.map((x) => ({
    name: x.name,
    up: x.up,
    rx: Math.round(netRates.get(x.name)?.[0] ?? 0),
    tx: Math.round(netRates.get(x.name)?.[1] ?? 0),
  }));
  const percents = cpuPercents(before, stat);
  threads = percents.slice(1);
  samples.push({
    time: now,
    cpu: percents[0] ?? 0,
    memUsed: mem.used,
    memCache: mem.cache,
    memVms: Math.min(mem.used, await vmMemory()),
    netRx: adapters.reduce((a, b) => a + b.rx, 0),
    netTx: adapters.reduce((a, b) => a + b.tx, 0),
    disks: [...diskRates].map(([name, [read, write, busy]]) => ({
      name,
      read: Math.round(read * 512),
      write: Math.round(write * 512),
      // Milliseconds busy per second.
      busy: Math.round(Math.min(100, busy / 10)),
    })),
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
    adapters,
    samples: samples.filter((x) => x.time > since),
  };
}
