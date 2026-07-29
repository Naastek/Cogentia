import http from 'node:http';
import supertest from 'supertest';
import { afterEach } from 'vitest';

const serversByApp = new Map<http.RequestListener, http.Server>();

function closeServer(server: http.Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error?: Error) => {
      if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
        reject(error);
        return;
      }
      resolve();
    });
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  });
}

function serverUrl(server: http.Server) {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('HTTP test server did not expose a TCP address after listen().');
  }
  const hostname = address.family === 'IPv6' ? '[::1]' : '127.0.0.1';
  return `http://${hostname}:${address.port}`;
}

afterEach(async () => {
  const servers = Array.from(serversByApp.values());
  serversByApp.clear();
  await Promise.all(servers.map((server) => closeServer(server)));
});

export default function request(app: http.RequestListener) {
  let server = serversByApp.get(app);
  if (!server?.listening) {
    server = http.createServer(app);
    server.keepAliveTimeout = 0;
    server.maxRequestsPerSocket = 1;
    server.listen(0);
    serversByApp.set(app, server);
  }
  return supertest(serverUrl(server));
}
