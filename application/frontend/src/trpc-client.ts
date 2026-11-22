import {
  TRPCLink,
  createTRPCProxyClient,
  httpBatchLink,
  loggerLink,
} from '@trpc/client';
import { observable } from '@trpc/server/observable';
//import type { AppRouter } from '@backend/server';
import { AppRouter } from '@backend/routers/appRouter';
// The session is an HttpOnly cookie. The header tells the server that the
// request comes from the web interface itself; without it, the server
// ignores the cookie, so other sites cannot use it.
const CLIENT_HEADER = 'x-hyparvisor-client';

// A session id of an older version, sent once to move it into the cookie.
let legacyToken: string | null = null;
export function setLegacyToken(token: string | null) {
  legacyToken = token;
}

const unauthorizedCallbacks: (() => void)[] = [];
export function onUnauthorized(callback: () => void) {
  unauthorizedCallbacks.push(callback);
}

const endSessionLink: TRPCLink<AppRouter> = () => {
  return ({ next, op }) => {
    return observable((observer) => {
      const unsubscribe = next(op).subscribe({
        next(value) {
          observer.next(value);
        },
        error(err) {
          // The session ended or was never there: show the login.
          if ((err.data?.code ?? '') == 'UNAUTHORIZED')
            for (const callback of unauthorizedCallbacks) callback();
          observer.error(err);
        },
        complete() {
          observer.complete();
        },
      });
      return unsubscribe;
    });
  };
};

const errorCallbacks: ((err: any) => void)[] = [];
export function addErrorCallback(callback: (err: any) => void) {
  errorCallbacks.push(callback);
}
const errorLink: TRPCLink<AppRouter> = () => {
  return ({ next, op }) => {
    return observable((observer) => {
      const unsubscribe = next(op).subscribe({
        next(value) {
          observer.next(value);
        },
        error(err) {
          for (const callback of errorCallbacks) callback(err);
          observer.error(err);
        },
        complete() {
          observer.complete();
        },
      });
      return unsubscribe;
    });
  };
};

function getTrpcUrl(): string {
  return window.location.origin + '/api/trpc';
}
export const client = createTRPCProxyClient<AppRouter>({
  links: [
    loggerLink(),
    endSessionLink,
    errorLink,
    httpBatchLink({
      url: getTrpcUrl(),
      headers: function () {
        const result: Record<string, string> = { [CLIENT_HEADER]: 'web' };
        if (legacyToken) result['authorization'] = legacyToken;
        return result;
      },
    }),
  ],
});
