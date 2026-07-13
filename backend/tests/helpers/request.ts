import http from 'node:http';
import supertest from 'supertest';
import { afterEach } from 'vitest';
const serversByApp = new Map<http.RequestListener, http.Server>();
function closeServer(server: http.Server) {
    return new Promise<void>((resolve, reject) => {
        server.closeIdleConnections?.();
        server.closeAllConnections?.();
        server.close((error?: Error) => {
            if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
                reject(error);
                return;
            }
            resolve();
        });
    });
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
    return supertest(server);
}
