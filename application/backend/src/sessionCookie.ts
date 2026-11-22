// The session of the web interface lives in an HttpOnly cookie, so a script
// on the page cannot read it. API clients keep sending the session id in
// the Authorization header.
//
// A cookie is sent along with requests from other sites as well. Two things
// keep them out: SameSite=Strict, and the header CLIENT_HEADER, without
// which the cookie is ignored. Another site cannot set that header without
// CORS, which Hyparvisor does not allow.

export const SESSION_COOKIE = 'hyparvisor_session';
export const CLIENT_HEADER = 'x-hyparvisor-client';

type Headers = Record<string, string | string[] | undefined>;

// The value of a cookie of the Cookie header.
export function readCookie(header: string | undefined, name: string) {
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.substring(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.substring(index + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

// The session id of a request: from Authorization, or from the cookie if
// the request comes from the web interface.
export function sessionFromRequest(headers: Headers) {
  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.trim() !== '')
    return auth.substring(auth.indexOf(' ') + 1);
  if (!headers[CLIENT_HEADER]) return null;
  const cookie = headers.cookie;
  return readCookie(
    Array.isArray(cookie) ? cookie.join('; ') : cookie,
    SESSION_COOKIE
  );
}

// Whether the browser reached Hyparvisor over HTTPS, directly or through a
// reverse proxy. Only then the cookie is marked Secure, so it also works
// over plain HTTP in a private network.
export function isHttps(encrypted: boolean, headers: Headers) {
  const proto = headers['x-forwarded-proto'];
  const first = (Array.isArray(proto) ? proto[0] : proto)?.split(',')[0];
  return encrypted || first?.trim() === 'https';
}

// Set-Cookie for a session ending at end, or removing it with end null.
export function sessionCookie(
  session: string | null,
  end: Date | null,
  secure: boolean
) {
  const parts = [
    `${SESSION_COOKIE}=${session ? encodeURIComponent(session) : ''}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    end ? `Expires=${end.toUTCString()}` : 'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
