import path from 'path';
import crypto from 'node:crypto';

function getPkgname() {
  const pkgname = path.basename(process.execPath);
  if (pkgname == 'bun' || pkgname == 'bun.exe') return 'hyparvisor';
  return pkgname;
}

export const pkgname = getPkgname();

let jwtRuntimeSecret = '';
export function getJwtRuntimeSecret() {
  if (jwtRuntimeSecret === '') {
    jwtRuntimeSecret = crypto.randomBytes(128).toString('base64url');
  }
  return jwtRuntimeSecret;
}

export const allowedJwtAlgorithms = ['HS256'] as const;
