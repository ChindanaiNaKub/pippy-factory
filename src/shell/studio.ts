import { spawnSync } from 'node:child_process';
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';

export const STUDIO_DEFAULT_PORT = 4321;

/** The only paths the server knows. A request path is never used as a file path. */
export const STUDIO_ROUTES = ['/', '/api/state', '/api/scan', '/api/proof', '/api/trace', '/api/spec'] as const;

export type StudioRoute = (typeof STUDIO_ROUTES)[number];

export interface StudioReply {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

export type StudioHandler = (route: StudioRoute) => StudioReply;

export interface StudioServerOptions {
  readonly port: number;
  readonly handler: StudioHandler;
}

export interface StudioServer {
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

const ROUTE_SET: ReadonlySet<string> = new Set(STUDIO_ROUTES);

export function jsonReply(status: number, value: unknown): StudioReply {
  return { status, contentType: 'application/json; charset=utf-8', body: `${JSON.stringify(value, null, 2)}\n` };
}

export function htmlReply(status: number, body: string): StudioReply {
  return { status, contentType: 'text/html; charset=utf-8', body };
}

export function textReply(status: number, body: string): StudioReply {
  return { status, contentType: 'text/plain; charset=utf-8', body: `${body}\n` };
}

/**
 * Loopback only: a request from another host or another site is refused before a
 * route is read. No write route exists, so a foreign site has nothing to post to.
 */
function requestGuard(headers: IncomingHttpHeaders, port: number): string | undefined {
  const expected = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (typeof headers.host !== 'string' || !expected.includes(headers.host)) {
    return 'the Host header is not this server';
  }
  const origin = headers.origin;
  if (origin !== undefined) {
    const allowed = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
    if (typeof origin !== 'string' || !allowed.includes(origin)) return 'the Origin header is not this server';
  }
  return undefined;
}

function pathOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    return new URL(url, 'http://127.0.0.1').pathname;
  } catch {
    return undefined;
  }
}

function portOf(server: Server, fallback: number): number {
  const address = server.address();
  return typeof address === 'object' && address !== null ? address.port : fallback;
}

function send(response: ServerResponse, reply: StudioReply): void {
  response.writeHead(reply.status, {
    'Content-Type': reply.contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
  });
  response.end(reply.body);
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

/** Binds to 127.0.0.1, resolves with the actual port so port 0 works in tests. */
export function startStudioServer(options: StudioServerOptions): Promise<StudioServer> {
  const server = createServer((request, response) => {
    const port = portOf(server, options.port);
    const refused = requestGuard(request.headers, port);
    if (refused !== undefined) {
      send(response, textReply(403, refused));
      return;
    }
    if (request.method !== 'GET') {
      send(response, textReply(405, 'pippy studio is read-only'));
      return;
    }
    const path = pathOf(request.url);
    if (path === undefined || !ROUTE_SET.has(path)) {
      send(response, textReply(404, 'no such route'));
      return;
    }
    send(response, options.handler(path as StudioRoute));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, '127.0.0.1', () => {
      const port = portOf(server, options.port);
      resolve({ port, url: `http://127.0.0.1:${port}`, close: () => closeServer(server) });
    });
  });
}

/** Best effort only: the CLI still prints the address when no browser opens. */
export function openInBrowser(url: string): string {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const result = spawnSync(command, args, { stdio: 'ignore', timeout: 3000 });
  return result.error === undefined && result.status === 0 ? `opened ${url}` : `could not open a browser; visit ${url}`;
}
