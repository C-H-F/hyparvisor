import { create } from 'zustand';

// Files cut or copied in the file browser, until they are pasted. A store
// of its own, so it survives opening another drive.
export type FileClipboard = {
  mode: 'cut' | 'copy';
  paths: string[];
} | null;

export const useFileClipboard = create<{
  clipboard: FileClipboard;
  set: (clipboard: FileClipboard) => void;
}>()((set) => ({
  clipboard: null,
  set: (clipboard) => set({ clipboard }),
}));

// "disk.qcow2" -> "disk (copy).qcow2", "disk (copy 2).qcow2", ... until the
// name is free; without a suffix "disk (2).qcow2", "disk (3).qcow2", ...
// Folders keep dots in their name.
export function freeName(
  name: string,
  taken: Set<string>,
  suffix: string,
  isFolder: boolean
) {
  if (!taken.has(name)) return name;
  const dot = isFolder ? -1 : name.lastIndexOf('.');
  const base = dot > 0 ? name.substring(0, dot) : name;
  const extension = dot > 0 ? name.substring(dot) : '';
  for (let i = 1; ; i++) {
    const label = suffix ? suffix + (i === 1 ? '' : ' ' + i) : String(i + 1);
    const candidate = `${base} (${label})${extension}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function joinPath(dir: string, name: string) {
  return (dir.endsWith('/') ? dir : dir + '/') + name;
}

export function splitPath(path: string) {
  const index = path.lastIndexOf('/');
  return {
    dir: index <= 0 ? '/' : path.substring(0, index),
    name: path.substring(index + 1),
  };
}
