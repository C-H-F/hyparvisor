import { eq, like } from 'drizzle-orm';
import { db } from './database/drizzle.js';
import { temporaries } from './database/schema.js';
import * as fs from 'node:fs/promises';
import { isFile } from './utils.js';
import { startCpuMonitor } from './system/cpuMonitor.js';
import { startHostMetrics } from './system/hostMetrics.js';
import { startVmMetrics } from './system/vmMetrics.js';
import { rollbackSwitchForInterface } from './system/networkManager.js';
export async function startup() {
  startCpuMonitor();
  startHostMetrics();
  startVmMetrics();
  await deleteTempraryFiles();
  await deleteTemporarySwitches();
}
async function deleteTempraryFiles() {
  const filesToDelete = db
    .select()
    .from(temporaries)
    .where(like(temporaries.key, 'file://%'))
    .all();
  for (const fileToDelete of filesToDelete) {
    const path = fileToDelete.key.substring('file://'.length);
    console.log('Deleting temporary file ', path);
    try {
      if (await isFile(path)) await fs.rm(path);
    } catch {
      console.error('Could not delete temporary file ', path);
      continue;
    }
    try {
      db.delete(temporaries).where(eq(temporaries.key, fileToDelete.key)).run();
    } catch {}
  }
}
async function deleteTemporarySwitches() {
  const prefix = 'ovs-switch://';
  const switchesToDelete = db
    .select()
    .from(temporaries)
    .where(like(temporaries.key, prefix + '%'))
    .all();
  for (const switchToDelete of switchesToDelete) {
    const iface = switchToDelete.key.substring(prefix.length);
    console.log('Deleting temporary switch ', iface);

    try {
      await rollbackSwitchForInterface(iface);
    } catch {
      console.error('Could not delete temporary switch ', iface);
      continue;
    }
    try {
      db.delete(temporaries)
        .where(eq(temporaries.key, switchToDelete.key))
        .run();
    } catch {}
  }
}
