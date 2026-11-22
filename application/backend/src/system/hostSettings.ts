import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Host name and time settings of the host. Reading needs no rights, changing
// goes through host-settings.sh as root.

const SCRIPT = '/usr/lib/hyparvisor/scripts/host-settings.sh';

export const timeSettings = z.object({
  // The clock of the host, in milliseconds, when it was read.
  now: z.number(),
  timezone: z.string(),
  // Whether the clock is synchronized over the network.
  ntp: z.boolean(),
  synchronized: z.boolean(),
  // False if no synchronization service is installed.
  canNtp: z.boolean(),
});
export type TimeSettings = z.infer<typeof timeSettings>;

// "Timezone=Europe/Vienna" lines of timedatectl show.
export function parseTimedatectl(output: string, now: number): TimeSettings {
  const values = new Map(
    output
      .split('\n')
      .filter((x) => x.includes('='))
      .map((x) => [
        x.substring(0, x.indexOf('=')),
        x.substring(x.indexOf('=') + 1),
      ])
  );
  return {
    now,
    timezone: values.get('Timezone') || 'UTC',
    ntp: values.get('NTP') === 'yes',
    synchronized: values.get('NTPSynchronized') === 'yes',
    canNtp: values.get('CanNTP') !== 'no',
  };
}

export async function getTimeSettings() {
  const { stdout } = await execFileAsync('timedatectl', ['show']);
  return parseTimedatectl(stdout, Date.now());
}

export async function listTimezones() {
  const { stdout } = await execFileAsync('timedatectl', ['list-timezones']);
  return stdout.split('\n').filter(Boolean);
}

// The message of the script on failure, instead of the command line.
async function run(command: 'hostname' | 'timezone' | 'ntp', value: string) {
  try {
    await execFileAsync('sudo', ['-n', SCRIPT, command, value]);
  } catch (exc) {
    const stderr = (exc as { stderr?: unknown })?.stderr;
    throw new Error(
      typeof stderr === 'string' && stderr.trim()
        ? stderr.trim().replace(/^host-settings: /, '')
        : `Could not change the ${command}.`
    );
  }
}

// One DNS label, as host-settings.sh checks it.
export const hostname = z
  .string()
  .regex(
    /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/,
    'A host name has up to 63 letters, digits and dashes, and does not start or end with a dash.'
  );

export const setHostname = (name: string) => run('hostname', name);
export const setTimezone = (zone: string) => run('timezone', zone);
export const setNtp = (on: boolean) => run('ntp', on ? 'on' : 'off');
