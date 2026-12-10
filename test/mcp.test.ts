import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MCP_ERRORS,
  MCP_INSTRUCTIONS,
  MCP_PROMPTS,
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES,
  MCP_SUPPORTED_VERSIONS,
  MCP_TOOLS,
  handleMcpMessage,
  invalidRequest,
  parseMcpLine,
  requestedProtocolVersion,
  type McpHandlers,
  type McpMessage,
} from '../src/core/index.js';

/**
 * Intent, from the approved plan (part 3, MCP depth): a client discovers what
 * the server speaks before it talks, an old client still gets a legacy
 * handshake, and the tools, prompts and structured answers are visible on the
 * wire. The captain's original words ask that any agent work with pippy, so the
 * surface has to be discoverable without reading this repository.
 */
const handlers: McpHandlers = {
  serverInfo: { name: 'pippy', version: '0.5.0' },
  callTool: (name) => ({ text: `answered ${name}`, structured: { tool: name, ok: true } }),
  readResource: (uri) => ({ text: `read ${uri}` }),
};

function request(method: string, params?: unknown): McpMessage {
  return { jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) };
}

function modern(method: string, version: string, params: Record<string, unknown> = {}): McpMessage {
  return request(method, {
    ...params,
    _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  });
}

async function resultOf(message: McpMessage, given: McpHandlers = handlers): Promise<Record<string, unknown>> {
  const reply = await handleMcpMessage(message, given);
  assert.ok(reply !== undefined && 'result' in reply, 'the server answered with a result');
  return reply.result as Record<string, unknown>;
}

describe('pippy mcp protocol', () => {
  it('reports its era and instructions before any other request', async () => {
    const result = await resultOf(modern('server/discover', '2026-07-28'));
    assert.equal(result.resultType, 'complete');
    assert.deepEqual(result.supportedVersions, MCP_SUPPORTED_VERSIONS);
    assert.equal(MCP_SUPPORTED_VERSIONS[0], '2026-07-28');
    assert.deepEqual(Object.keys(result.capabilities as object).sort(), ['prompts', 'resources', 'tools']);
    assert.deepEqual((result._meta as Record<string, unknown>)['io.modelcontextprotocol/serverInfo'], {
      name: 'pippy',
      version: '0.5.0',
    });
    assert.equal(result.instructions, MCP_INSTRUCTIONS);
    assert.equal(MCP_INSTRUCTIONS.split('. ').length, 3, 'the loop is three sentences');
  });

  it('answers an initialize with the highest legacy version it implements, never an echoed one', async () => {
    for (const asked of ['2025-03-26', '2026-07-28', '2099-01-01']) {
      const result = await resultOf(request('initialize', { protocolVersion: asked }));
      assert.equal(result.protocolVersion, MCP_PROTOCOL_VERSION);
      assert.equal(result.instructions, MCP_INSTRUCTIONS);
      assert.deepEqual(result.serverInfo, { name: 'pippy', version: '0.5.0' });
    }
  });

  it('falls back to its own protocol version when a legacy client names none', async () => {
    const result = await resultOf(request('initialize'));
    assert.equal(result.protocolVersion, MCP_PROTOCOL_VERSION);
  });

  it('refuses a declared version it does not speak and names the ones it does', async () => {
    const reply = await handleMcpMessage(modern('tools/list', '1900-01-01'), handlers);
    assert.ok(reply !== undefined && 'error' in reply);
    assert.equal(reply.error.code, MCP_ERRORS.unsupportedProtocolVersion);
    assert.deepEqual(reply.error.data, { supported: [...MCP_SUPPORTED_VERSIONS], requested: '1900-01-01' });
  });

  it('reads the declared version only from _meta, not from legacy params', () => {
    assert.equal(requestedProtocolVersion(modern('ping', '2026-07-28')), '2026-07-28');
    assert.equal(requestedProtocolVersion(request('ping', { protocolVersion: '2026-07-28' })), undefined);
    assert.equal(requestedProtocolVersion(request('ping', { _meta: { unrelated: 1 } })), undefined);
  });

  it('lists six tools with titles, annotations and schemas on the structured three', async () => {
    const tools = (await resultOf(request('tools/list'))).tools as typeof MCP_TOOLS;
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ['factory_status', 'factory_context', 'scan_diff', 'check_invariants', 'factory_advance', 'pippy_check'],
    );
    for (const tool of tools) {
      assert.equal(typeof tool.title, 'string');
      assert.ok(tool.title.length > 0);
      assert.equal(tool.annotations.openWorldHint, false);
      assert.equal(typeof tool.inputSchema, 'object');
    }
    for (const name of ['factory_status', 'factory_context', 'scan_diff', 'pippy_check']) {
      const tool = tools.find((candidate) => candidate.name === name);
      assert.equal(tool?.annotations.readOnlyHint, true, `${name} only reads`);
      assert.equal(typeof tool?.outputSchema, 'object', `${name} has an output schema`);
    }
    const advance = tools.find((tool) => tool.name === 'factory_advance');
    assert.equal(advance?.annotations.readOnlyHint, false);
    assert.equal(advance?.annotations.destructiveHint, true);
  });

  it('advertises the refuse verdict and bounds the proof size', async () => {
    const tools = (await resultOf(request('tools/list'))).tools as typeof MCP_TOOLS;
    const verdictEnum = (name: string): readonly string[] => {
      const tool = tools.find((candidate) => candidate.name === name);
      const properties = tool?.outputSchema?.['properties'] as Record<string, Record<string, unknown>>;
      return properties['verdict']?.['enum'] as readonly string[];
    };
    for (const name of ['factory_status', 'scan_diff', 'pippy_check']) {
      assert.ok(verdictEnum(name).includes('refuse'), `${name} must allow the refuse verdict it returns`);
    }
    const proof = tools.find((candidate) => candidate.name === 'check_invariants');
    const properties = proof?.inputSchema['properties'] as Record<string, Record<string, unknown>>;
    assert.equal(typeof properties['runs']?.['maximum'], 'number');
    assert.equal(typeof properties['steps']?.['maximum'], 'number');
  });

  it('lists and resolves the four prompts a client shows as commands', async () => {
    const listed = (await resultOf(modern('prompts/list', '2026-07-28'))).prompts as readonly { readonly name: string }[];
    assert.deepEqual(
      listed.map((prompt) => prompt.name),
      ['fix_change', 'explain_block', 'explain_rule', 'ship_check'],
    );

    for (const prompt of MCP_PROMPTS) {
      const args = prompt.name === 'explain_rule' ? { rule: 'boundary/import' } : {};
      const result = await resultOf(request('prompts/get', { name: prompt.name, arguments: args }));
      assert.equal(result.resultType, 'complete');
      assert.equal(result.description, prompt.description);
      const messages = result.messages as readonly { readonly role: string; readonly content: { readonly text: string } }[];
      assert.equal(messages.length, 1);
      assert.equal(messages[0]?.role, 'user');
      assert.match(messages[0]?.content.text ?? '', /pippy|factory/);
    }
  });

  it('refuses a prompt it does not serve', async () => {
    const reply = await handleMcpMessage(request('prompts/get', { name: 'delete_all' }), handlers);
    assert.ok(reply !== undefined && 'error' in reply);
    assert.equal(reply.error.code, MCP_ERRORS.invalidParams);
    assert.match(reply.error.message, /unknown prompt: delete_all/);
  });

  it('passes a tool call through with its text and structured content', async () => {
    const result = await resultOf(request('tools/call', { name: 'factory_status', arguments: {} }));
    assert.deepEqual(result.content, [{ type: 'text', text: 'answered factory_status' }]);
    assert.deepEqual(result.structuredContent, { tool: 'factory_status', ok: true });
  });

  it('keeps text only when a tool has no structured answer', async () => {
    const plain: McpHandlers = { ...handlers, callTool: () => ({ text: 'answered' }) };
    const result = await resultOf(request('tools/call', { name: 'factory_status' }), plain);
    assert.deepEqual(result.content, [{ type: 'text', text: 'answered' }]);
    assert.equal(result.structuredContent, undefined);
  });

  it('marks a tool that could not answer as an error result', async () => {
    const failing: McpHandlers = { ...handlers, callTool: () => ({ text: 'no spec', failed: true }) };
    const result = await resultOf(request('tools/call', { name: 'factory_status' }), failing);
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, [{ type: 'text', text: 'no spec' }]);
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

  it('lists the two resources and reads the one that was asked for', async () => {
    const list = await resultOf(request('resources/list'));
    assert.deepEqual(
      (list.resources as readonly { uri: string }[]).map((resource) => resource.uri),
      MCP_RESOURCES.map((resource) => resource.uri),
    );

    const read = await resultOf(request('resources/read', { uri: 'pippy://context' }));
    assert.deepEqual(read.contents, [{ uri: 'pippy://context', mimeType: 'text/plain', text: 'read pippy://context' }]);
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
