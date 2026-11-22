import { inferAsyncReturnType } from '@trpc/server';
import { CreateNextContextOptions } from '@trpc/server/adapters/next';
import { clientAddress } from './loginThrottle.js';

export async function createContext({ req }: CreateNextContextOptions) {
  async function getSessionFromHeader() {
    const auth = req?.headers?.authorization;
    if (typeof auth === 'string') {
      const index = auth.indexOf(' ');
      return auth.substring(index + 1);
    }
    return null;
  }
  const session = await getSessionFromHeader();
  return {
    session,
    // The address of the browser, also behind a reverse proxy on the host.
    address: clientAddress(
      req?.socket?.remoteAddress,
      req?.headers?.['x-forwarded-for']
    ),
  };
}
export type Context = inferAsyncReturnType<typeof createContext>;
