import path from 'path';

function getPkgname() {
  const pkgname = path.basename(process.execPath);
  if (pkgname == 'bun' || pkgname == 'bun.exe') return 'hyparvisor';
  return pkgname;
}

export const pkgname = getPkgname();
