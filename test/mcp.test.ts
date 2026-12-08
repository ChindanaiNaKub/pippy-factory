import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES,
  MCP_TOOLS,
  handleMcpMessage,
  invalidRequest,
  parseMcpLine,
  type McpHandlers,
  type McpMessage,
} from '../src/core/index.js';

/**
 * Intent, from the approved plan (part agent-adapters) and the captain's words
 * ("it will be used with existing coding agents, like anything can use on top
 * of it claude code, codex, opencode, cursor or anything"): the factory speaks
 * the protocol every one of those agents already understands, and the five tool
 * names the plan fixed are the whole public surface.
 */
const handlers: McpHandlers = {
  serverInfo: { name: 'pippy', version: '0.5.0' },
  callTool: (name) => ({ text: `answered ${name}` }),
  readResource: (uri) => ({ text: `read ${uri}` }),
};

function request(method: string, params?: unknown): McpMessage {
  return { jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) };
}

describe('pippy mcp protocol', () => {
  it('answers initialize with a version, both capabilities and its name', async () => {
    const reply = await handleMcpMessage(request('initialize', { protocolVersion: '2025-03-26' }), handlers);
    assert.ok(reply !== undefined && 'result' in reply);
    const result = reply.result as {
      protocolVersion: string;
      capabilities: Record<string, unknown>;
      serverInfo: { name: string; version: string };
    };
    assert.equal(result.protocolVersion, '2025-03-26');
    assert.deepEqual(Object.keys(result.capabilities).sort(), ['resources', 'tools']);
    assert.deepEqual(result.serverInfo, { name: 'pippy', version: '0.5.0' });
  });

  it('falls back to its own protocol version when the client names none', async () => {
    const reply = await handleMcpMessage(request('initialize'), handlers);
    assert.ok(reply !== undefined && 'result' in reply);
    assert.equal((reply.result as { protocolVersion: string }).protocolVersion, MCP_PROTOCOL_VERSION);
  });

  it('lists exactly the five tools the plan named, each with a schema', async () => {
    const reply = await handleMcpMessage(request('tools/list'), handlers);
    assert.ok(reply !== undefined && 'result' in reply);
    const tools = (reply.result as { tools: typeof MCP_TOOLS }).tools;
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ['factory_status', 'factory_context', 'scan_diff', 'check_invariants', 'factory_advance'],
    );
    for (const tool of tools) assert.equal(typeof tool.inputSchema, 'object');
  });

  it('says nothing to a notification, which the protocol forbids answering', async () => {
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: null, method: 'notifications/initialized' }, handlers);
    assert.equal(reply, undefined);
  });

  it('answers an unknown method with a method-not-found error instead of closing', async () => {
    const reply = await handleMcpMessage(request('tools/unknown'), handlers);
    assert.ok(reply !== undefined && 'error' in reply);
    assert.equal(reply.error.code, -32601);
  });

  it('rejects an unknown tool by name before dispatch', async () => {
    const reply = await handleMcpMessage(request('tools/call', { name: 'rm_rf' }), handlers);
    assert.ok(reply !== undefined && 'error' in reply);
    assert.equal(reply.error.code, -32602);
    assert.match(reply.error.message, /unknown tool: rm_rf/);
  });

  it('passes a tool call through and wraps the text in one content block', async () => {
    const reply = await handleMcpMessage(request('tools/call', { name: 'factory_status', arguments: {} }), handlers);
    assert.ok(reply !== undefined && 'result' in reply);
    assert.deepEqual(reply.result, { content: [{ type: 'text', text: 'answered factory_status' }] });
  });

  it('marks a tool that could not answer as an error result', async () => {
    const failing: McpHandlers = { ...handlers, callTool: () => ({ text: 'no spec', failed: true }) };
    const reply = await handleMcpMessage(request('tools/call', { name: 'factory_status' }), failing);
    assert.ok(reply !== undefined && 'result' in reply);
    assert.deepEqual(reply.result, { content: [{ type: 'text', text: 'no spec' }], isError: true });
  });

  it('lists the two resources and reads the one that was asked for', async () => {
    const list = await handleMcpMessage(request('resources/list'), handlers);
    assert.ok(list !== undefined && 'result' in list);
    assert.deepEqual(
      (list.result as { resources: readonly { uri: string }[] }).resources.map((resource) => resource.uri),
      MCP_RESOURCES.map((resource) => resource.uri),
    );

    const read = await handleMcpMessage(request('resources/read', { uri: 'pippy://context' }), handlers);
    assert.ok(read !== undefined && 'result' in read);
    assert.deepEqual(read.result, {
      contents: [{ uri: 'pippy://context', mimeType: 'text/plain', text: 'read pippy://context' }],
    });
  });

  it('refuses a resource it does not serve', async () => {
    const reply = await handleMcpMessage(request('resources/read', { uri: 'file:///etc/passwd' }), handlers);
    assert.ok(reply !== undefined && 'error' in reply);
    assert.equal(reply.error.code, -32602);
  });

  it('reads a request from one line and names a line that is not a request', () => {
    assert.equal(parseMcpLine('   ').kind, 'empty');
    assert.equal(parseMcpLine('{oops').kind, 'invalid');
    assert.equal(parseMcpLine('{"jsonrpc":"2.0","id":3}').kind, 'invalid');

    const parsed = parseMcpLine('{"jsonrpc":"2.0","id":3,"method":"ping","params":{}}');
    assert.equal(parsed.kind, 'message');
    assert.ok(parsed.kind === 'message');
    assert.equal(parsed.message.id, 3);
    assert.equal(parsed.message.method, 'ping');
  });

  it('answers an invalid line with the parse error code and no id', () => {
    const reply = invalidRequest('a request must name a method');
    assert.ok('error' in reply);
    assert.equal(reply.id, null);
    assert.equal(reply.error.code, -32600);
    assert.match(reply.error.message, /method/);
  });
});
