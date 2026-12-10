import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../', import.meta.url);
const readme = readFileSync(new URL('README.md', root), 'utf8');

describe('README promise table', () => {
  const match = readme.match(/<!-- promises:begin -->([\s\S]*?)<!-- promises:end -->/) as RegExpMatchArray;
  assert.ok(match, 'the promise markers exist');
  const rows = (match[1] as string)
    .trim()
    .split('\n')
    .filter((line) => /^\|/.test(line) && !/^\|\s*---/.test(line) && !/Promise\s*\|/.test(line));

  it('lists exactly 13 promises', () => {
    assert.equal(rows.length, 13, `expected 13 rows, saw ${rows.length}`);
  });

  for (const row of rows) {
    const cells = row.split('|').map((c) => c.trim()).filter(Boolean);
    const testCell = cells[2]!;
    const fileMatch = testCell.match(/`(test\/[^`]+\.test\.ts)`/);
    const titleMatch = testCell.match(/"([^"]+)"/);
    assert.ok(fileMatch, `row names a test file: ${row}`);
    assert.ok(titleMatch, `row names a test title: ${row}`);
    const file = fileMatch![1]!;
    const title = titleMatch![1];

    it(`names an existing test for: ${cells[0]}`, () => {
      const path = new URL(file.replace(/^test\//, 'test/'), root);
      // resolve relative to project root
      const full = new URL(file, root);
      assert.ok(existsSync(full), `${file} exists`);
      const content = readFileSync(full, 'utf8');
      assert.ok(content.includes(title!), `${file} contains the title "${title}"`);
    });
  }
});
