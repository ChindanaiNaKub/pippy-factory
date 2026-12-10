import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import {
  MCP_PROMPTS,
  RULES,
  formatRuleExplanation,
  handleMcpMessage,
  ruleExplanation,
  type McpHandlers,
} from '../src/core/index.js';

/**
 * Intent, from the captain's words for PIF-39 part 4: a person new to
 * engineering should not blindly trust agent code, so pippy must explain one
 * rule at a time - the bad example, why it hurts, what it costs later, the
 * good example and the question only a person can answer. The failure this
 * catches is a rule whose explanation is missing a section, or a surface that
 * invents its own wording instead of reading the one rule table.
 */
const CLI = new URL('../src/cli/main.js', import.meta.url).pathname;
const ROOT = new URL('../../', import.meta.url).pathname;

const SECTION_LABELS = ['Bad example:', 'Why it hurts:', 'What it costs later:', 'Good example:', 'Ask:'] as const;

function runExplain(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, 'explain', ...args], { cwd: ROOT, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function sectionValue(text: string, label: string): string {
  const line = text.split('\n').find((entry) => entry.trimStart().startsWith(label));
  assert.ok(line !== undefined, `the explanation carries a "${label}" section`);
  return line.trimStart().slice(label.length).trim();
}

const handlers: McpHandlers = {
  serverInfo: { name: 'pippy', version: '0.5.0' },
  callTool: (name) => ({ text: `answered ${name}` }),
  readResource: (uri) => ({ text: `read ${uri}` }),
};

describe('pippy explain <rule>', () => {
  it('prints every section, non-empty and from the rule table, for every rule id', () => {
    assert.ok(RULES.length > 0, 'the rule table is not empty');
    for (const rule of RULES) {
      const result = runExplain(rule.id);
      assert.equal(result.status, 0, `${rule.id}: ${result.stderr}`);
      assert.match(result.stdout, new RegExp(`^pippy explain ${rule.id.replace('/', '\\/')} · `));
      assert.equal(sectionValue(result.stdout, 'Bad example:'), rule.badExample, rule.id);
      assert.equal(sectionValue(result.stdout, 'Why it hurts:'), rule.why, rule.id);
      assert.equal(sectionValue(result.stdout, 'What it costs later:'), `${rule.later} (${rule.horizon})`, rule.id);
      assert.equal(sectionValue(result.stdout, 'Good example:'), rule.goodExample, rule.id);
      assert.equal(sectionValue(result.stdout, 'Ask:'), rule.ask, rule.id);
      for (const label of SECTION_LABELS) {
        assert.ok(sectionValue(result.stdout, label).length > 0, `${rule.id} ${label} must not be empty`);
      }
      // The CLI prints the one formatter, so the MCP prompt below cannot drift from it.
      for (const line of formatRuleExplanation(ruleExplanation(rule.id)!)) {
        assert.ok(result.stdout.includes(line), `${rule.id} prints: ${line}`);
      }
    }
  });

  it('prints the same explanation as JSON for one rule', () => {
    const result = runExplain('boundary/import', '--json');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), ruleExplanation('boundary/import'));
  });

  it('refuses a missing or unknown rule and names the known ids', () => {
    const missing = runExplain();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /explain needs a rule id:/);
    assert.match(missing.stderr, /boundary\/import/);

    const unknown = runExplain('nope/not-a-rule');
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /unknown rule: nope\/not-a-rule/);
    assert.match(unknown.stderr, /known rules: .*cognition\/nesting/);
  });
});

describe('the explain_rule MCP prompt', () => {
  it('is listed with a required rule argument', () => {
    const prompt = MCP_PROMPTS.find((candidate) => candidate.name === 'explain_rule');
    assert.ok(prompt !== undefined, 'explain_rule is served');
    assert.equal(prompt.arguments.length, 1);
    assert.equal(prompt.arguments[0]?.name, 'rule');
    assert.equal(prompt.arguments[0]?.required, true);
    assert.match(prompt.arguments[0]?.description ?? '', /boundary\/import/);
  });

  it('renders the bad example, why, later cost, good example and ask for every rule id', async () => {
    for (const rule of RULES) {
      const reply = await handleMcpMessage(
        { jsonrpc: '2.0', id: 1, method: 'prompts/get', params: { name: 'explain_rule', arguments: { rule: rule.id } } },
        handlers,
      );
      assert.ok(reply !== undefined && 'result' in reply, `${rule.id} answered`);
      const messages = (reply.result as { messages: readonly { content: { text: string } }[] }).messages;
      const text = messages[0]?.content.text ?? '';
      assert.equal(sectionValue(text, 'Bad example:'), rule.badExample, rule.id);
      assert.equal(sectionValue(text, 'Why it hurts:'), rule.why, rule.id);
      assert.equal(sectionValue(text, 'What it costs later:'), `${rule.later} (${rule.horizon})`, rule.id);
      assert.equal(sectionValue(text, 'Good example:'), rule.goodExample, rule.id);
      assert.equal(sectionValue(text, 'Ask:'), rule.ask, rule.id);
      for (const label of SECTION_LABELS) {
        assert.ok(sectionValue(text, label).length > 0, `${rule.id} ${label} must not be empty`);
      }
    }
  });

  it('refuses a missing or unknown rule argument by name', async () => {
    for (const params of [
      { name: 'explain_rule', arguments: {} },
      { name: 'explain_rule' },
      { name: 'explain_rule', arguments: { rule: 'nope/not-a-rule' } },
    ]) {
      const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'prompts/get', params }, handlers);
      assert.ok(reply !== undefined && 'error' in reply);
      assert.equal(reply.error.code, -32602);
    }
    const unknown = await handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'prompts/get', params: { name: 'explain_rule', arguments: { rule: 'nope/not-a-rule' } } },
      handlers,
    );
    assert.ok(unknown !== undefined && 'error' in unknown);
    assert.match(unknown.error.message, /unknown rule: nope\/not-a-rule/);
  });
});
