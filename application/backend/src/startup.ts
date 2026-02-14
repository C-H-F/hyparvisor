import { eq, like } from 'drizzle-orm';
import { db } from './database/drizzle.js';
import { temporaries } from './database/schema.js';
import * as fs from 'node:fs/promises';
import { isFile } from './utils.js';
import { startCpuMonitor } from './system/cpuMonitor.js';
export async function startup() {
  startCpuMonitor();
  await deleteTempraryFiles();
}
async function deleteTempraryFiles() {
  const filesToDelete = db
    .select()
    .from(temporaries)
    .where(like(temporaries.key, 'file://%'))
    .all();
  for (const fileToDelete of filesToDelete) {
    const path = fileToDelete.key.substring('file://'.length);

    try {
      if (await isFile(path)) await fs.rm(path);
    } catch {
      continue;
    }
    try {
      db.delete(temporaries).where(eq(temporaries.key, fileToDelete.key)).run();
    } catch {}
  }
}
