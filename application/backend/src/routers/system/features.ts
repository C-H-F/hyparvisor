import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { forwardProc2Fnc } from '../../utils.js';
import fs from 'fs/promises';
import nfs from 'node:fs/promises';
import path from 'node:path';
import { pkgname } from '../../common.js';
import { snapshotBeforeChange } from '../../system/recovery.js';
import {
  changeFeatures,
  isPackageInstalled,
} from '../../system/packageManager.js';
import { makeLiveResponse } from '../../liveResponse.js';
import { stripANSI } from 'bun';
import { refuseInSnapshot } from './common.js';

// Installing and removing features.

const zFeature = z.object({
  pkgname: z.string(),
  pkgdesc: z.string(),
  depends: z.string().array(),
  installed: z.boolean(),
});


export const featuresRouter = trpc.router({
  //#region changeFeatures
  changeFeatures: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/changeFeatures',
        tags: ['system'],
        summary: 'Installs or removes hyparvisor features.',
      },
    })
    .input(
      z.object({
        add: z
          .string()
          .min(1)
          .max(50)
          .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid feature name format')
          .array(),
        remove: z
          .string()
          .min(1)
          .max(50)
          .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid feature name format')
          .array(),
      })
    )
    .output(z.string())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await refuseInSnapshot();
      const liveResponse = makeLiveResponse();

      (async () => {
        try {
          const libvirtWasInstalled = await isPackageInstalled('libvirt');
          const ovsWasInstalled = await isPackageInstalled('openvswitch');
          const kernelModulesHookWasInstalled = await isPackageInstalled(
            'kernel-modules-hook'
          );

          // A way back if the new packages break the system.
          if (input.add.length > 0 || input.remove.length > 0) {
            liveResponse.addChunk(`📸 Boot snapshot\n`);
            await snapshotBeforeChange((chunk) =>
              liveResponse.addChunk(chunk)
            );
          }

          if (input.remove.length > 0) {
            liveResponse.addChunk(
              `\n❌️ Removing ${input.remove.map((x) => `"${x}"`).join(', ')}\n`
            );
            await changeFeatures('remove', input.remove, (chunk) =>
              liveResponse.addChunk(stripANSI(chunk))
            );
          }
          if (input.add.length > 0) {
            liveResponse.addChunk(
              `\n📦 Installing ${input.add.map((x) => `"${x}"`).join(', ')}\n`
            );
            await changeFeatures('install', input.add, (chunk) =>
              liveResponse.addChunk(stripANSI(chunk))
            );
          }

          const runCommand = async (cmd: string[]) => {
            const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
            await forwardProc2Fnc(proc, (chunk) =>
              liveResponse.addChunk(chunk)
            );
            await proc.exited;
          };

          // Start and stop libvirt service if necessary
          const libvirtIsInstalled = await isPackageInstalled('libvirt');
          const ovsIsInstalled = await isPackageInstalled('openvswitch');
          const kernelModulesHookInstalled = await isPackageInstalled(
            'kernel-modules-hook'
          );

          if (
            libvirtWasInstalled != libvirtIsInstalled ||
            ovsWasInstalled != ovsIsInstalled
          )
            await runCommand(['sudo', 'systemctl', 'daemon-reload']);

          if (!ovsWasInstalled && ovsIsInstalled) {
            liveResponse.addChunk(`\n🚀 Starting ovs-vswitchd service.\n`);
            await runCommand([
              'sudo',
              'systemctl',
              'enable',
              '--now',
              'ovs-vswitchd',
            ]);
          }

          if (ovsWasInstalled && !ovsIsInstalled) {
            liveResponse.addChunk(`\n🔪 Stopping ovs-vswitchd service.\n`);
            await runCommand([
              'sudo',
              'systemctl',
              'disable',
              '--now',
              'ovs-vswitchd',
            ]);
          }

          if (!libvirtWasInstalled && libvirtIsInstalled) {
            liveResponse.addChunk(`\n🚀 Starting libvirtd service.\n`);
            // Start and enable libvirtd
            await runCommand([
              'sudo',
              'systemctl',
              'enable',
              '--now',
              'virtlogd.service',
              'libvirtd.service',
            ]);
          }
          if (libvirtWasInstalled && !libvirtIsInstalled) {
            liveResponse.addChunk(`\n🔪 Stopping libvirtd service.\n`);

            await runCommand([
              'sudo',
              'systemctl',
              'disable',
              '--now',
              'libvirtd.service',
              'libvirtd.socket',
              'libvirtd-ro.socket',
              'libvirtd-admin.socket',
            ]);
          }
          if (!kernelModulesHookWasInstalled && kernelModulesHookInstalled) {
            liveResponse.addChunk(
              `\n🚀 Starting linux-modules-cleanup.service.\n`
            );
            await runCommand([
              'sudo',
              'systemctl',
              'enable',
              '--now',
              'linux-modules-cleanup.service',
            ]);
          }
          if (kernelModulesHookWasInstalled && !kernelModulesHookInstalled) {
            liveResponse.addChunk(
              `\n🔪 Stopping linux-modules-cleanup.service.\n`
            );
            await runCommand([
              'sudo',
              'systemctl',
              'disable',
              '--now',
              'linux-modules-cleanup.service',
            ]);
          }

          liveResponse.addChunk(`\n✅️ Features changed.\n`);
        } catch (ex) {
          liveResponse.addChunk(
            `\n💣️ An exception occurred changing features! ${ex}\n`
          );
        } finally {
          liveResponse.done();
        }
      })();
      return liveResponse.getId();
    }),
  //#endregion installFeature
  //#region getFeatures
  getFeatures: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getFeatures',
        tags: ['system'],
        summary: 'Checks the system for available features.',
      },
    })
    .input(z.void())
    .output(zFeature.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);

      if (!(await nfs.exists(FEATURE_DIR))) return [];
      const dirs = await fs.readdir(FEATURE_DIR);
      const result = [] as z.infer<typeof zFeature>[];
      for (const dir of dirs) {
        const featurePath = path.join(FEATURE_DIR, dir);
        result.push(await readPkgbuild(path.join(featurePath, 'PKGBUILD')));
      }
      return result;
    }),
  //#endregion getFeatures
});

function regexAt(str: string, r: RegExp, index: number = 1) {
  const match = str.match(r);
  if (!match) return null;
  return match.at(index) ?? null;
}

const FEATURE_DIR = `/usr/share/${pkgname}/features`;
async function readPkgbuild(path: string) {
  const pkgbuild = await fs.readFile(path, 'utf-8');

  const pkgname =
    regexAt(pkgbuild, /^\s*pkgname\s*=\s*([^\n]+)$/m)?.trim() ?? '';
  const pkgdesc = JSON.parse(
    regexAt(pkgbuild, /^\s*pkgdesc\s*=\s*([^\n]+)$/m)?.trim() ?? '""'
  );
  const depends = (regexAt(pkgbuild, /^\s*depends\s*=\s*\(([^)]+)\)/m) ?? '')
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x != '')
    .map((x) => JSON.parse(x));

  const installed = await isPackageInstalled(pkgname);
  return { pkgname, pkgdesc, depends, installed };
}
