import FileBrowser, { FsEntry } from '@/components/file-browser/file-browser';
import StandardLayout from '@/components/layout/standard-layout';
import { useAsyncEffect } from '@/lib/react-utils';
import { client } from '@/trpc-client';
import { useEffect, useState } from 'react';
import { DriveList } from '@/components/drive-list';

export async function ls(path: string) {
  const entries: FsEntry[] = await client.file.ls.query({ path });
  entries.forEach((x) => {
    const regex = /^(.*)\.(\d+)\.hyparvisor_download$/;
    const result = regex.exec(x.name);
    if (!result || result.length != 3) return;
    const filename = result[1];
    const size = result[2];
    x.alias = filename;
    x.targetSize = +size;
  });
  return entries;
}
export async function rm(path: string) {
  await client.file.rm.mutate({ path });
}
export async function mkdir(path: string) {
  await client.file.mkdir.mutate({ path });
}
export async function mv(src: string, dst: string) {
  await client.file.mv.mutate({ source: src, destination: dst });
}
export async function cp(src: string, dst: string) {
  await client.file.cp.mutate({ source: src, destination: dst });
}
export async function properties(path: string) {
  return client.file.properties.query({ path });
}
export async function touch(path: string) {
  await client.file.touch.mutate({ path });
}
export async function download(url: string, destination: string) {
  await client.file.download.mutate({ source: url, destination });
}
export async function mkQcow2(path: string, size: number) {
  await client.file.mkQcow2.mutate({ path, size });
}

type DownloadFnc = typeof download;
type MkQcow2Fnc = typeof mkQcow2;

export default function Storage() {
  // A link may name the folder, otherwise the storage of Hyparvisor.
  const [path, setPath] = useState<string | null>(
    window.location.hash.length > 1 ? window.location.hash.substring(1) : null
  );
  const [downloadFnc, setDownloadFnc] = useState<null | DownloadFnc>(null);
  const [mkQcow2Fnc, setMkQcow2Fnc] = useState<null | MkQcow2Fnc>(null);
  // Remounts the browser when a drive is opened, it only reads defaultPath
  // once.
  const [browserKey, setBrowserKey] = useState(0);
  const open = (target: string) => {
    setPath(target);
    setBrowserKey((x) => x + 1);
  };
  useAsyncEffect(async () => {
    const curlAvailable = await client.system.isCommandAvailable.query({
      command: 'curl',
    });
    const qemuImgAvailable = await client.system.isCommandAvailable.query({
      command: 'qemu-img',
    });
    setDownloadFnc(() => (curlAvailable ? download : null));
    setMkQcow2Fnc(() => (qemuImgAvailable ? mkQcow2 : null));
  }, []);

  const [storage, setStorage] = useState<StorageInfo | null>(null);
  useEffect(() => {
    client.system.getStorageInfo
      .query()
      .then((x) => {
        setStorage(x);
        setPath((current) => current ?? x.path);
      })
      .catch(() => setPath((current) => current ?? '/'));
  }, []);
  useEffect(() => {
    if (path !== null) window.location.hash = path;
  }, [path]);
  return (
    <StandardLayout>
      <DriveList storage={storage} onOpen={open} />
      {path !== null && (
        <FileBrowser
          key={browserKey}
          defaultPath={path}
          onNavigate={(path) => setPath(path)}
          ls={ls}
          rm={rm}
          mv={mv}
          cp={cp}
          properties={properties}
          touch={touch}
          mkdir={(path: string) => mkdir(path)}
          mkQcow2={mkQcow2Fnc}
          download={downloadFnc}
        />
      )}
    </StandardLayout>
  );
  // existing code
}

type StorageInfo = Awaited<
  ReturnType<typeof client.system.getStorageInfo.query>
>;
