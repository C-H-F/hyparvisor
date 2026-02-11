import { WebSocketServer, WebSocket } from 'ws';
import { connect } from 'node:net';
import { closeSocketWithError } from './utils.js';

export function createWebsockifyWrapper(args: { rootPath: string }) {
  const rootPath = args.rootPath;

  const websocketServer = new WebSocketServer({
    noServer: true,
  });

  // --- DER FIX: Header erzwingen ---
  // Da wir uns im Express/Node-Kompatibilitätsmodus befinden,
  // müssen wir noVNC hart sagen: "Ja, wir sprechen binary."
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

      // Port extrahieren (z.B. /websockify/5900 -> 5900)
      const pathPart = urlStr.substring(rootPath.length);
      // Entferne führende Slashes, falls vorhanden
      const portStr = pathPart.replace(/^\//, '');
      const serverPort = parseInt(portStr, 10);

      if (isNaN(serverPort) || serverPort < 1 || serverPort > 65535) {
        closeSocketWithError(socket, `Invalid Port: ${portStr}`);
        return;
      }

      // Fake Request Header Shim für 'ws' Library unter Bun
      const headersShim: Record<string, string> = {};
      if (request.headers && typeof request.headers === 'object') {
        Object.assign(headersShim, request.headers);
      }

      // Request-Kopie erstellen, damit ws den Key findet
      const reqForWs = {
        ...request,
        headers: headersShim,
        url: urlStr,
      };

      websocketServer.handleUpgrade(reqForWs, socket, head, (wsClient) => {
        // Binärmodus für Performance
        wsClient.binaryType = 'arraybuffer';

        // TCP Verbindung zur VM (QEMU)
        const tcpSocket = connect(
          { port: serverPort, host: '127.0.0.1' },
          () => {
            console.log(
              `[Websockify] 🔗 Bridge established :${serverPort} <-> Browser`
            );
          }
        );

        // VM -> Browser
        tcpSocket.on('data', (data) => {
          if (wsClient.readyState === WebSocket.OPEN) {
            // WICHTIG: { binary: true } erzwingen
            wsClient.send(data, { binary: true });
          }
        });

        // Browser -> VM
        wsClient.on('message', (msg) => {
          tcpSocket.write(msg as any);
        });

        // Cleanup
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
