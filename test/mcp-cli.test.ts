import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the approved plan (part agent-adapters) and the captain's words
 * ("it will be used with existing coding agents ... claude code, codex, opencode,
 * cursor or anything"): an agent that can only speak MCP still sees the same
 * factory a person sees, and a move it asks for is refused exactly when the
 * terminal would refuse it.
 */
describe('pippy mcp end to end', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('answers a whole session: discovery, handshake, six tools, four prompts and both resources', () => {
    const root = briefed('session');
    const { replies } = session(root, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'server/discover',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } },
      },
      { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: null, method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      { jsonrpc: '2.0', id: 4, method: 'prompts/list' },
      { jsonrpc: '2.0', id: 5, method: 'resources/list' },
    ]);

    assert.equal(replies.length, 5, 'a notification gets no reply');
    assert.deepEqual(replyAt(replies, 0).result.supportedVersions, ['2026-07-28', '2025-06-18']);
    assert.equal(replyAt(replies, 1).result.serverInfo?.name, 'pippy');
    assert.deepEqual(
      replyAt(replies, 2).result.tools?.map((tool) => tool.name),
      ['factory_status', 'factory_context', 'scan_diff', 'check_invariants', 'factory_advance', 'pippy_check'],
    );
    assert.deepEqual(
      replyAt(replies, 3).result.prompts?.map((prompt) => prompt.name),
      ['fix_change', 'explain_block', 'explain_rule', 'ship_check'],
    );
    assert.deepEqual(
      replyAt(replies, 4).result.resources?.map((resource) => resource.uri),
      ['pippy://context', 'pippy://status'],
    );
  });

  it('ends the session quietly when the client hangs up mid-reply', async () => {
    const root = briefed('hangup');
    const child = spawn(process.execPath, [CLI, 'mcp'], { cwd: root });
    const stderr: string[] = [];
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => stderr.push(chunk));
    const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));

    // One reply proves the server is awake, then the reader goes away exactly as an
    // agent that quit would, while a second request is answered into the dead pipe.
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
    await new Promise<void>((resolve) => child.stdout.once('data', () => resolve()));
    child.stdout.destroy();
    child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');

    const status = await exited;
    assert.equal(status, 0, 'a closed pipe is the end of the session, not a failure');
    assert.equal(stderr.join(''), '', 'and it says nothing an agent would read as broken');
  });

  it('shows the same four chunks as pippy glance', () => {
    const root = briefed('status');
    const card = run(root, 'glance');
    const { replies } = session(root, [call(1, 'factory_status')]);
    const text = textOf(replies[0]);
    assert.equal(text, card.stdout.trimEnd());
    assert.equal(text.split('\n').length, 4);
    assert.match(text, /^pippy · clean · ◉─○─○─○─○ · Brief/);
  });

  it('names what it knows about the project', () => {
    const root = briefed('context');
    const { replies } = session(root, [call(1, 'factory_context')]);
    const lines = textOf(replies[0]).split('\n');
    assert.match(lines[0] ?? '', /^pippy context · context · typescript 3$/);
    assert.match(lines[1] ?? '', /^Commands test$/);
    assert.match(lines[2] ?? '', /^Layers core-shell · 2 layers · /);
    assert.match(lines[3] ?? '', /^spec [0-9a-f]{12} · 6 invariants · 4 transitions · step brief \(active\)$/);
  });

  it('reports a clean change in one line and a boundary leak as a repair', () => {
    const root = briefed('scan');
    const clean = session(root, [call(1, 'scan_diff')]);
    assert.equal(textOf(clean.replies[0]), 'clean · no finding in this change');

    writeFileSync(join(root, 'src', 'core', 'leak.ts'), ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'));

    const dirty = session(root, [call(1, 'scan_diff')]);
    const lines = textOf(dirty.replies[0]).split('\n');
    // The leak is a block-severity rule that advises by default; the new module also has no test beside it, which is the second line.
    assert.equal(lines.length, 2, 'one finding is one line');
    assert.match(lines[0] ?? '', /^src\/core\/leak\.ts:1 boundary\/import · /);
    assert.match(lines[1] ?? '', /^src\/core\/leak\.ts:1 debt\/untested-module · /);
  });

  it('runs the proof and reports its verdict', () => {
    const root = briefed('prove');
    const { replies } = session(root, [call(1, 'check_invariants')]);
    const text = textOf(replies[0]);
    assert.match(text.split('\n')[0] ?? '', /^pippy prove · pass · 6 invariants/);
    assert.match(text, /6 invariants/);
    assert.match(text, /4\/4 transitions/);
  });

  it('moves the factory exactly as the terminal does', () => {
    const root = briefed('advance');
    const moved = session(root, [call(1, 'factory_advance', { action: 'pass' })]);
    assert.match(textOf(moved.replies[0]), /^pippy step · ●─◉─○─○─○ · revision 1\n {2}Build \(active\)/);

    // Retry is only for a blocked step, so asking now is refused exactly as the terminal refuses it.
    const illegal = session(root, [call(1, 'factory_advance', { action: 'retry' })]);
    assert.match(textOf(replyAt(illegal.replies, 0)), /build is active; only a blocked step can retry/);
    assert.equal(replyAt(illegal.replies, 0).result.isError, true);

    const blocked = session(root, [call(1, 'factory_advance', { action: 'fail' })]);
    assert.match(textOf(replyAt(blocked.replies, 0)), /●─✕─○─○─○/);
    const retried = session(root, [call(1, 'factory_advance', { action: 'retry' })]);
    assert.match(textOf(replyAt(retried.replies, 0)), /●─◉─○─○─○/);
  });

  it('refuses a saved state the recorded trace cannot reach', () => {
    const root = briefed('hand-edited');
    // A state that skipped Build has no move in the trace to explain it.
    writeFileSync(
      join(root, '.pippy', 'state.json'),
      JSON.stringify(
        { step: 'clean', statuses: { brief: 'passed', build: 'passed', clean: 'active', prove: 'pending', ship: 'pending' }, revision: 2 },
        null,
        2,
      ),
    );

    const { replies } = session(root, [call(1, 'factory_advance', { action: 'pass' })]);
    const text = textOf(replies[0]);
    assert.match(text, /the recorded trace does not reach the saved state/);
    assert.match(text, /run pippy step restart/);
  });

  it('returns structured fields beside the same text for status, context and scan', () => {
    const root = briefed('structured');
    const status = replyAt(session(root, [call(1, 'factory_status')]).replies, 0);
    assert.equal(status.result.structuredContent?.['verdict'], 'clean');
    assert.equal((status.result.structuredContent?.['chunks'] as readonly unknown[]).length, 4);
    assert.equal(textOf(status), run(root, 'glance').stdout.trimEnd());

    const context = replyAt(session(root, [call(1, 'factory_context')]).replies, 0);
    assert.equal(context.result.structuredContent?.['project'], 'structured');
    assert.deepEqual(context.result.structuredContent?.['commands'], ['test']);
    assert.equal((context.result.structuredContent?.['spec'] as Record<string, unknown>)['invariants'], 6);

    const scan = replyAt(session(root, [call(1, 'scan_diff')]).replies, 0);
    assert.deepEqual(scan.result.structuredContent?.['findings'], []);
    assert.equal(scan.result.structuredContent?.['verdict'], 'clean');
    assert.equal(textOf(scan), 'clean · no finding in this change');
  });

  it('checks the whole change in one call: card, one next command and both gates', () => {
    const root = briefed('check');
    const checked = replyAt(session(root, [call(1, 'pippy_check')]).replies, 0);
    const lines = textOf(checked).split('\n');
    assert.equal(lines.length, 5, 'four card chunks and one check line');
    assert.match(lines[0] ?? '', /^pippy · clean · /);
    assert.match(lines[3] ?? '', /^Next pippy step pass at Brief/);
    assert.equal(lines[4], 'Check scan clean · prove pass');

    const structured = checked.result.structuredContent;
    assert.equal(structured?.['verdict'], 'clean');
    assert.equal((structured?.['card'] as readonly unknown[]).length, 4);
    assert.match(structured?.['next'] as string, /^Next pippy step pass at Brief/);
    assert.equal(structured?.['scan'], 'scan clean');
    assert.equal(structured?.['proof'], 'prove pass');
  });

  it('names the repair and the passing proof when the change only advises', () => {
    const root = briefed('check-advised');
    writeFileSync(join(root, 'src', 'core', 'leak.ts'), ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'));
    const checked = replyAt(session(root, [call(1, 'pippy_check')]).replies, 0);
    const lines = textOf(checked).split('\n');
    assert.equal(lines.length, 5);
    assert.match(lines[0] ?? '', /^pippy · needs a look · /);
    assert.match(lines[3] ?? '', /^Next src\/core\/leak\.ts:1 boundary\/import/);
    assert.equal(lines[4], 'Check scan 0 stopping · 2 advisory · prove pass');
    assert.equal(checked.result.structuredContent?.['verdict'], 'needs a look');
  });

  it('serves the card as a resource and refuses a project it cannot read', () => {
    const root = briefed('resource');
    const served = session(root, [{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'pippy://status' } }]);
    assert.equal(replyAt(served.replies, 0).result.contents?.[0]?.text, run(root, 'glance').stdout.trimEnd());

    const unbriefed = repo({ 'package.json': JSON.stringify({ name: 'unbriefed', scripts: {} }) });
    const missing = session(unbriefed, [call(1, 'factory_status')]);
    assert.equal(replyAt(missing.replies, 0).result.isError, true);
    assert.match(textOf(replyAt(missing.replies, 0)), /run pippy init/);
  });
});

function call(id: number, name: string, args?: Record<string, unknown>): Record<string, unknown> {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, ...(args === undefined ? {} : { arguments: args }) } };
}

interface Reply {
  readonly id: number;
  readonly result: {
    readonly content?: readonly { readonly text: string }[];
    readonly isError?: boolean;
    readonly tools?: readonly { readonly name: string }[];
    readonly prompts?: readonly { readonly name: string }[];
    readonly resources?: readonly { readonly uri: string }[];
    readonly supportedVersions?: readonly string[];
    readonly structuredContent?: Record<string, unknown>;
    readonly serverInfo?: { readonly name: string };
    readonly contents?: readonly { readonly text: string }[];
  };
}

function session(root: string, requests: readonly unknown[]): { replies: Reply[]; stderr: string } {
  const input = `${requests.map((request) => JSON.stringify(request)).join('\n')}\n`;
  const result = spawnSync(process.execPath, [CLI, 'mcp'], { cwd: root, input, encoding: 'utf8', timeout: 60_000 });
  const replies = result.stdout
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Reply);
  return { replies, stderr: result.stderr };
}

function replyAt(replies: readonly Reply[], index: number): Reply {
  const found = replies[index];
  assert.ok(found !== undefined, `the server answered request ${index + 1}`);
  return found;
}

function textOf(reply: Reply | undefined): string {
  assert.ok(reply !== undefined, 'the server answered');
  const content = reply.result.content;
  assert.ok(content !== undefined, 'the answer holds content');
  return content.map((block) => block.text).join('\n');
}

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A committed core/shell project that has been through `pippy init`. */
function briefed(name: string): string {
  const root = repo({
    'package.json': JSON.stringify({ name, scripts: { test: 'node --test' } }),
    'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
    'src/shell/save.ts': 'import { total } from "../core/order.js";\nexport const save = total;\n',
    'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
  });
  const init = run(root, 'init', '--no-adapters');
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-mcp-'));
  roots.push(root);
  writeFileSync(join(root, '.gitignore'), '.pippy/state.json\n.pippy/trace.jsonl\n.pippy/intent.json\n');
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture');
  return root;
}

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
