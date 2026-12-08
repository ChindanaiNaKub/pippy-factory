import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MCP_ERRORS, handleMcpMessage, type McpHandlers, type McpMessage } from '../src/core/index.js';

/**
 * Rule, from the approved part-3 plan and the MCP 2026-07-28 versioning spec:
 * on every request, the server either speaks a protocol version it implements
 * or refuses that request with -32022 naming exactly the versions it implements;
 * its discovery result advertises exactly those versions, and its legacy
 * initialize answer never names one it does not implement.
 *
 * Bounded check: the declared versions a client can realistically send are a
 * finite set of dated revisions (plus an empty string and no declaration), and
 * the check runs every one against four methods, five initialize asks and both
 * discovery paths. The expected answers are written from the rule and the spec,
 * not read from the server being checked.
 */
const IMPLEMENTED = ['2026-07-28', '2025-06-18'] as const;
const LEGACY = '2025-06-18';
const DECLARED = ['2026-07-28', '2025-06-18', '2025-11-25', '2025-03-26', '2024-11-05', '1900-01-01', '2099-01-01', ''];
const METHODS = [
  { method: 'tools/list', params: {} },
  { method: 'tools/call', params: { name: 'pippy_check', arguments: {} } },
  { method: 'prompts/list', params: {} },
  { method: 'resources/list', params: {} },
] as const;
const INITIALIZE_ASKS = ['2026-07-28', '2025-06-18', '2025-11-25', '2025-03-26', ''];

const handlers: McpHandlers = {
  serverInfo: { name: 'pippy', version: '0.5.0' },
  callTool: () => ({ text: 'answered' }),
  readResource: () => ({ text: 'read' }),
};

function declaredRequest(method: string, version: string | undefined, params: Record<string, unknown>): McpMessage {
  return {
    jsonrpc: '2.0',
    id: 1,
    method,
    params: {
      ...params,
      ...(version === undefined
        ? {}
        : { _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {} } }),
    },
  };
}

describe('every MCP request names a version the server speaks (bounded check)', () => {
  it('refuses exactly the undeclared versions across every method', async () => {
    let cases = 0;
    for (const { method, params } of METHODS) {
      for (const version of [...DECLARED, undefined]) {
        const reply = await handleMcpMessage(declaredRequest(method, version, params), handlers);
        assert.ok(reply !== undefined, `${method} with ${String(version)} answered`);
        const speaks = version !== undefined && (IMPLEMENTED as readonly string[]).includes(version);
        if (speaks || version === undefined) {
          assert.ok('result' in reply, `${method} with ${String(version)} is served`);
        } else {
          assert.ok('error' in reply, `${method} with ${String(version)} is refused`);
          assert.equal(reply.error.code, MCP_ERRORS.unsupportedProtocolVersion);
          assert.deepEqual(reply.error.data, { supported: [...IMPLEMENTED], requested: version });
        }
        cases += 1;
      }
    }
    assert.equal(cases, 36, '4 methods × 9 version cases');
  });

  it('advertises exactly the implemented versions to every probe it serves', async () => {
    let cases = 0;
    for (const version of [...DECLARED, undefined]) {
      const reply = await handleMcpMessage(declaredRequest('server/discover', version, {}), handlers);
      assert.ok(reply !== undefined);
      const speaks = version !== undefined && (IMPLEMENTED as readonly string[]).includes(version);
      if (speaks || version === undefined) {
        assert.ok('result' in reply, `discovery with ${String(version)} is served`);
        const result = reply.result as { supportedVersions: readonly string[] };
        assert.deepEqual(result.supportedVersions, [...IMPLEMENTED]);
      } else {
        assert.ok('error' in reply, `discovery with ${String(version)} is refused`);
        assert.deepEqual(reply.error.data, { supported: [...IMPLEMENTED], requested: version });
      }
      cases += 1;
    }
    assert.equal(cases, 9, 'one discovery decision per declaration');
  });

  it('answers a legacy handshake with an implemented version for every version asked', async () => {
    let cases = 0;
    for (const asked of INITIALIZE_ASKS) {
      const reply = await handleMcpMessage(
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: asked } },
        handlers,
      );
      assert.ok(reply !== undefined && 'result' in reply);
      const result = reply.result as { protocolVersion: string };
      assert.equal(result.protocolVersion, LEGACY);
      assert.ok((IMPLEMENTED as readonly string[]).includes(result.protocolVersion));
      cases += 1;
    }
    assert.equal(cases, 5, 'five legacy version asks');
  });
});
