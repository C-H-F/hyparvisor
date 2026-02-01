import fs from 'fs/promises';
let lastCpuInfo: number[] | null = null;
let interval: NodeJS.Timeout | null = null;

type CpuUsage = {
  time: number;
  usage: number;
  user: number;
  nice: number;
  system: number;
  idle: number;
  iowait: number;
  irq: number;
  softirq: number;
  steal: number;
};

const cpuUsages = [] as CpuUsage[];

export function startCpuMonitor() {
  if (interval) return;
  interval = setInterval(async () => {
    const data = await fs.readFile('/proc/stat', 'utf8');
    const cpuLine = data.substring('cpu '.length, data.indexOf('\n'));
    const times = cpuLine.trim().split(/\s+/).map(Number);
    if (!lastCpuInfo) {
      // No previous CPU values.
      lastCpuInfo = times;
      return;
    }
    const diffs = times.map((t, i) => t - lastCpuInfo![i]);
    const totalDiff = diffs.reduce((a, b) => a + b, 0);
    if (totalDiff <= 0) return;

    const [user, nice, system, idle, iowait, irq, softirq, steal] = diffs;

    const activeLoad = totalDiff - idle - iowait;

    const toPercent = (val: number) => {
      const percent = (val / totalDiff) * 100;
      return Math.min(100, Math.max(0, parseFloat(percent.toFixed(1))));
    };

    lastCpuInfo = times;

    cpuUsages.push({
      time: Date.now(),
      usage: toPercent(activeLoad),
      user: toPercent(user),
      nice: toPercent(nice),
      system: toPercent(system),
      idle: toPercent(idle),
      iowait: toPercent(iowait),
      irq: toPercent(irq),
      softirq: toPercent(softirq),
      steal: toPercent(steal),
    });
    if (cpuUsages.length > 60) cpuUsages.shift();
  }, 1000);
}
export function stopCpuMonitor() {
  if (!interval) return;
  clearInterval(interval);
  interval = null;
}
export function getCpuUsage(count: number) {
  if (cpuUsages.length <= 0) return [];
  return cpuUsages.slice(Math.max(0, cpuUsages.length - count));
}
