import { inferAsyncReturnType } from '@trpc/server';
import type { CreateExpressContextOptions } from '@trpc/server/adapters/express';
import { clientAddress } from './loginThrottle.js';
import { isHttps, sessionCookie, sessionFromRequest } from './sessionCookie.js';

export async function createContext({ req, res }: CreateExpressContextOptions) {
  const headers = req?.headers ?? {};
  const secure = isHttps(
    !!(req?.socket as { encrypted?: boolean })?.encrypted,
    headers
  );
  return {
    // From the Authorization header, or the cookie of the web interface.
    session: sessionFromRequest(headers),
    // The address of the browser, also behind a reverse proxy on the host.
    address: clientAddress(
      req?.socket?.remoteAddress,
      headers['x-forwarded-for']
    ),
    // Sets or, with null, removes the session cookie of the browser.
    setSessionCookie(session: string | null, end: Date | null) {
      res?.append('Set-Cookie', sessionCookie(session, end, secure));
    },
  };
}
export type Context = inferAsyncReturnType<typeof createContext>;
