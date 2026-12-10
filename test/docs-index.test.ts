import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../', import.meta.url);
const docsDir = new URL('docs/', root);

describe('docs/llms.txt index', () => {
  it('recomputes every row size from the file', () => {
    const text = readFileSync(new URL('docs/llms.txt', root), 'utf8');
    const rows = [...text.matchAll(/^\| (docs\/[^\s|]+\.md) \| (\d+) \| ([^|]+?) \| ([^|]+?) \|$/gm)];
    assert.ok(rows.length > 0, 'the index carries rows');
    for (const row of rows) {
      const page = row[1]!;
      const bytes = row[2]!;
      const actual = statSync(new URL(page.replace(/^docs\//, 'docs/'), root)).size;
      const corrected = `| ${page} | ${actual} |`;
      assert.equal(Number(bytes), actual, `size drift for ${page}: corrected row is ${corrected}`);
    }
  });

  it('has a row for every markdown page under docs/', () => {
    const text = readFileSync(new URL('docs/llms.txt', root), 'utf8');
    const rows = new Set([...text.matchAll(/^\| (docs\/[^\s|]+\.md) \|/gm)].map((m) => m[1]));
    const pages = readdirSync(docsDir)
      .filter((name) => name.endsWith('.md'))
      .map((name) => `docs/${name}`)
      .sort();
    for (const page of pages) {
      assert.ok(rows.has(page), `missing row for ${page}`);
    }
  });
});
