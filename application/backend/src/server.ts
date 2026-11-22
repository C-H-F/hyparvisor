import express from 'express';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import { appRouter } from './routers/appRouter.js';
import { createOpenApiExpressMiddleware } from 'trpc-openapi';
import swaggerUi from 'swagger-ui-express';
import { openApiDocument } from './openapi.js';
import { createContext } from './context.js';
import { createWebsocketShell } from './wsShell.js';
import { setWebSocketShellRequestTokenFunction } from './routers/systemRouter.js';
import { createWebsockifyWrapper } from './websockify.js';
import { parseArgs } from 'node:util';
import { getIpAddresses, toNumber } from './utils.js';
import { runServerActions } from './serverActions.js';
import { startup } from './startup.js';
import {
  allowedJwtAlgorithms,
  getJwtRuntimeSecret,
  pkgname,
} from './common.js';
import jwt from 'jsonwebtoken';
import { handleBackupDownload } from './system/vmBackup.js';
import { handleRestoreUpload } from './system/vmRestore.js';

export type AppRouter = typeof appRouter;

const DEFAULT_PORT = 80;
const DEFAULT_WEB_ROOT = '/usr/share/' + pkgname + '/html';

const parsedArguments = parseArgs({
  args: process.argv,
  options: {
    port: { type: 'string', short: 'p' },
    'web-root': { type: 'string' },
  },
  allowPositionals: true,
});

const port = toNumber(
  parsedArguments.values.port,
  toNumber(process.env.HYPARVISOR_PORT, DEFAULT_PORT)
);
const webRoot =
  parsedArguments.values['web-root'] ??
  process.env.HYPARVISOR_WEB_ROOT ??
  DEFAULT_WEB_ROOT;
const location = '/api';
const app = express();
const trpcExpressOptions: Parameters<typeof createExpressMiddleware>[0] = {
  router: appRouter,
  createContext,
};

app.use(location + '/trpc', createExpressMiddleware(trpcExpressOptions));
app.use(
  location + '/rest',
  createOpenApiExpressMiddleware(trpcExpressOptions as any)
);
// A plain link, so that the browser saves large backups itself.
app.get(location + '/vm/backup/:token', handleBackupDownload);
// The upload of a backup, unpacked while it is received.
app.post(location + '/vm/restore/:id', handleRestoreUpload);
app.use(location, swaggerUi.serve);
app.get(location, swaggerUi.setup(openApiDocument));

//Host static files from _htdocs
app.use(express.static(webRoot));
app.use(function (_req, res, _next) {
  res.sendFile('index.html', { root: webRoot });
});

const server = app.listen(port);
// Uploads and downloads of backups can take hours.
server.requestTimeout = 0;

const websockifyWrapper = createWebsockifyWrapper({
  rootPath: '/websockify/',
  resolvePort: (urlPath: string) => {
    try {
      const x = jwt.verify(urlPath, getJwtRuntimeSecret(), {
        algorithms: [allowedJwtAlgorithms[0]],
      }) as { port: number; host?: string };
      return { host: x.host ?? '127.0.0.1', port: +x.port };
    } catch (ex) {
      throw new Error(`Invalid token: ${ex}`);
    }
  },
});

const websocketShell = createWebsocketShell('/api/shell');
setWebSocketShellRequestTokenFunction(websocketShell.requestAccess); //TODO: Change to a better solution when there is time.
server.on('upgrade', (request, socket, head) => {
  if (request.url?.startsWith('/websockify/')) {
    websockifyWrapper.handleUpgrade(request, socket, head);
    return;
  }

  if (request.url?.startsWith('/api/shell/')) {
    websocketShell.handleUpgrade(request, socket, head);
    return;
  }

  // Unknown upgrade URL.
  socket.destroy();
});

console.log('🚀 Hyparvisor running.');
console.log(`🌐 Serving static files from: ${webRoot}`);
console.log(`🔌 Listening on ports:`);
for (const ip of getIpAddresses()) {
  console.log(
    `  - http://${ip.indexOf(':') >= 0 ? '[' + ip + ']' : ip}:${port}/`
  );
}
startup();
runServerActions();
