import { WebSocketServer, WebSocket } from 'ws';
import { connect } from 'node:net';
import { closeSocketWithError } from './utils.js';

export function defaultWebsockifyPortResolver(urlPath: string) {
  const portStr = urlPath.replace(/^\//, '');
  const serverPort = parseInt(portStr, 10);
  return serverPort;
}

export function createWebsockifyWrapper(args: {
  rootPath: string;
  resolvePort?: (urlPath: string) => number;
}) {
  const rootPath = args.rootPath;
  const resolvePort = args.resolvePort ?? defaultWebsockifyPortResolver;

  const websocketServer = new WebSocketServer({
    noServer: true,
  });

  websocketServer.on('headers', (headers, _req) => {
    headers.push('Sec-WebSocket-Protocol: binary');
  });

  return {
    handleUpgrade: async function (request: any, socket: any, head: any) {
      const urlStr = request.url || '';

      if (!urlStr.startsWith(rootPath)) {
        socket.destroy();
        return;
      }

      const pathPart = urlStr.substring(rootPath.length);

      let serverPort: number;
      try {
        serverPort = resolvePort(pathPart);
      } catch (error: any) {
        console.warn(`[Websockify] 🔒 Auth Failed: ${error.message}`);
        // HTTP 403 Forbidden antworten und schließen
        closeSocketWithError(socket, `HTTP/1.1 403 Forbidden\r\n\r\n`);
        return;
      }

      if (isNaN(serverPort) || serverPort < 1 || serverPort > 65535) {
        closeSocketWithError(
          socket,
          `Invalid Port: '${pathPart}' => ${serverPort}`
        );
        return;
      }

      const headersShim: Record<string, string> = {};
      if (request.headers && typeof request.headers === 'object') {
        Object.assign(headersShim, request.headers);
      }

      const reqForWs = {
        ...request,
        headers: headersShim,
        url: urlStr,
      };

      websocketServer.handleUpgrade(reqForWs, socket, head, (wsClient) => {
        wsClient.binaryType = 'arraybuffer';

        const tcpSocket = connect(
          { port: serverPort, host: '127.0.0.1' },
          () => {
            console.log(
              `[Websockify] 🔗 Bridge established :${serverPort} <-> Browser`
            );
          }
        );

        tcpSocket.on('data', (data) => {
          if (wsClient.readyState === WebSocket.OPEN) {
            wsClient.send(data, { binary: true });
          }
        });

        wsClient.on('message', (msg) => {
          tcpSocket.write(msg as any);
        });

        wsClient.on('close', () => tcpSocket.end());
        wsClient.on('error', () => tcpSocket.end());
        tcpSocket.on('error', (e) => {
          console.error(`[TCP Error] ${e.message}`);
          wsClient.close();
        });
        tcpSocket.on('close', () => wsClient.close());
      });
    },
  };
}
