import assert from 'node:assert/strict';
import { spawnSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { startStudioServer, STUDIO_ROUTES, type StudioServer } from '../src/shell/index.js';
import { studioHandler } from '../src/cli/studio.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];
const servers: StudioServer[] = [];

/**
 * Intent, from the approved plan: a real loopback server serves every route
 * read-only, agrees with the CLI about a refused move, and never turns a
 * request path into a file path.
 */
describe('pippy studio end to end', () => {
  after(async () => {
    for (const server of servers) await server.close();
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('serves every route, refuses what the CLI refuses and keeps paths out of the filesystem', async () => {
    const root = fixture();
    const refused = run(root, 'step', 'pass');
    assert.equal(refused.status, 2, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /trace/, 'the CLI refuses the move on the untrusted trace');

    const server = await startStudioServer({ port: 0, handler: studioHandler(root) });
    servers.push(server);

    for (const route of STUDIO_ROUTES) {
      const answer = await fetchPath(`${server.url}${route}`);
      assert.equal(answer.status, 200, `${route}: ${answer.body}`);
      assert.match(answer.contentType, /^(text\/html|application\/json)/, `${route}: ${answer.contentType}`);
    }

    const page = await fetchPath(`${server.url}/`);
    for (const panel of ['Machine', 'Change', 'Proof', 'Trace']) {
      assert.match(page.body, new RegExp(panel), `the page is missing ${panel}`);
    }
    assert.match(page.body, /Read-only/i);
    assert.match(page.contentType, /^text\/html/);
    assert.match(String(page.headers['content-security-policy'] ?? ''), /default-src 'none'/);

    const state = JSON.parse((await fetchPath(`${server.url}/api/state`)).body) as {
      state: { step: string };
      allowedActions: string[];
      gates: { traceClear: boolean };
    };
    assert.equal(state.state.step, 'build');
    assert.equal(state.gates.traceClear, false);
    assert.deepEqual(state.allowedActions, ['restart'], 'the page offers only the move the CLI would accept');

    const scan = JSON.parse((await fetchPath(`${server.url}/api/scan`)).body) as { verdict: string };
    assert.ok(scan.verdict === 'clean' || scan.verdict === 'needs a look' || scan.verdict === 'blocked');
    const proof = JSON.parse((await fetchPath(`${server.url}/api/proof`)).body) as { verdict: string };
    assert.equal(proof.verdict, 'blocked');
    const trace = JSON.parse((await fetchPath(`${server.url}/api/trace`)).body) as { moves: number };
    assert.equal(trace.moves, 0);
    const spec = JSON.parse((await fetchPath(`${server.url}/api/spec`)).body) as { digest: string };
    assert.match(spec.digest, /^[0-9a-f]+$/);

    const foreignHost = await fetchPath(`${server.url}/`, { host: 'evil.example:4321' });
    assert.equal(foreignHost.status, 403);
    const foreignOrigin = await fetchPath(`${server.url}/`, { origin: 'https://evil.example' });
    assert.equal(foreignOrigin.status, 403);
    const posted = await fetchPath(`${server.url}/api/state`, { method: 'POST' });
    assert.equal(posted.status, 405, 'there is no write route');
    const traversal = await fetchPath(`${server.url}/api/../../etc/passwd`);
    assert.equal(traversal.status, 404);
    assert.doesNotMatch(traversal.body, /root:/, 'a request path never reaches a file outside the routes');
    const unknown = await fetchPath(`${server.url}/api/nope`);
    assert.equal(unknown.status, 404);
  });

  it('prints the address from the command and records it locally', async () => {
    const root = fixture();
    const child = spawn(process.execPath, [CLI, 'studio', '--port', '0', '--json'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const printed = await firstAddress(child);
      assert.match(printed.url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal(printed.readOnly, true);
      const saved = JSON.parse(readFileSync(join(root, '.pippy', 'studio.json'), 'utf8')) as { url: string; port: number };
      assert.equal(saved.url, printed.url);
      assert.equal(saved.port, printed.port);

      const page = await fetchPath(`${printed.url}/`);
      assert.equal(page.status, 200);
      assert.match(page.body, /pippy studio/);
    } finally {
      await stopChild(child);
    }
  });
});

interface FetchOptions {
  readonly host?: string;
  readonly origin?: string;
  readonly method?: string;
}

function fetchPath(
  url: string,
  options: FetchOptions = {},
): Promise<{ status: number; contentType: string; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (options.host !== undefined) headers['Host'] = options.host;
    if (options.origin !== undefined) headers['Origin'] = options.origin;
    const request = httpRequest(url, { method: options.method ?? 'GET', headers }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          contentType: String(response.headers['content-type'] ?? ''),
          headers: response.headers,
          body,
        });
      });
    });
    request.on('error', reject);
    request.end();
  });
}

function firstAddress(child: ChildProcess): Promise<{ url: string; port: number; readOnly: boolean }> {
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error(`studio printed no address: ${text}`)), 5000);
    child.stdout?.on('data', (chunk: Buffer) => {
      text += chunk.toString();
      const match = /\{[\s\S]*?\}/.exec(text);
      if (match === null) return;
      try {
        clearTimeout(timer);
        resolve(JSON.parse(match[0]) as { url: string; port: number; readOnly: boolean });
      } catch {
        return;
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`studio exited ${String(code)}: ${text}`));
    });
    child.once('error', reject);
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  await exited;
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-studio-'));
  roots.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'studio-fixture', scripts: { test: 'node --test' } }));
  mkdirSync(join(root, 'src', 'core'), { recursive: true });
  writeFileSync(join(root, 'src/core/order.ts'), 'export function total(items: number[]) {\n  return items.length;\n}\n');
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture');

  const init = run(root, 'init');
  assert.equal(init.status, 0, init.stderr);

  // A state past Brief with no trace is exactly the case the CLI refuses on.
  writeFileSync(
    join(root, '.pippy', 'state.json'),
    JSON.stringify({
      step: 'build',
      statuses: { brief: 'passed', build: 'active', clean: 'pending', prove: 'pending', ship: 'pending' },
      revision: 1,
    }),
  );
  return root;
}

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
