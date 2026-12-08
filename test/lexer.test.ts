import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lexSource } from '../src/core/index.js';

/**
 * Intent, from the approved plan's AST sensors: a rule must read code, never a
 * comment or a string that only looks like code, and "nested too deep" must count
 * conditions and loops rather than function bodies and object literals.
 */
describe('source lexer', () => {
  it('keeps code, comments and string contents apart', () => {
    const source = lexSource(
      'src/order.ts',
      ['// Date.now() in a comment', "const label = 'Math.random() in a string';", 'const now = Date.now();'].join('\n'),
    );
    const [commentLine, stringLine, codeLine] = source.lines;
    assert.equal(commentLine?.comment, '// Date.now() in a comment');
    assert.equal(commentLine?.code.includes('Date.now'), false);
    assert.deepEqual(stringLine?.strings, ['Math.random() in a string']);
    assert.equal(stringLine?.code.includes('Math.random'), false);
    assert.match(codeLine?.code ?? '', /Date\.now/);
    assert.equal(codeLine?.comment, '');
  });

  it('counts only conditions and loops as nesting', () => {
    const source = lexSource(
      'src/order.ts',
      [
        'export function route(a, b, c, d) {',
        '  const shape = {',
        '    inner: {',
        '      value: 1,',
        '    },',
        '  };',
        '  if (a) {',
        '    for (const item of b) {',
        '      while (c) {',
        '        if (d) {',
        '          return item;',
        '        }',
        '      }',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    );
    const returnLine = source.lines.find((line) => line.raw.includes('return item'));
    assert.equal(returnLine?.controlDepth, 4);
    const innerLiteral = source.lines.find((line) => line.raw.includes('value: 1'));
    assert.equal(innerLiteral?.controlDepth, 0);
  });

  it('reads python indentation as block depth', () => {
    const source = lexSource(
      'app/order.py',
      ['def place(order):', '    if order:', '        for item in order:', '            return item'].join('\n'),
    );
    const returnLine = source.lines.find((line) => line.raw.includes('return item'));
    assert.equal(returnLine?.controlDepth, 2);
  });

  it('keeps a multi-line template open so its text is never read as code', () => {
    const source = lexSource(
      'src/shell/message.ts',
      ['const message = `line one', 'Date.now() in a template', '`;', 'if (flag) {', '  return message;', '}'].join('\n'),
    );
    assert.equal(source.lines[1]?.code.includes('Date.now'), false);
    assert.equal(source.lines[2]?.strings[0]?.includes('Date.now'), true);
    assert.match(source.lines[3]?.code ?? '', /if \(flag\) \{/);
  });

  it('reads a regex literal as code, not as the start of a comment', () => {
    const source = lexSource('src/url.ts', ['const scheme = /https?:\\/\\//;', 'if (scheme) {', '  return true;', '}'].join('\n'));
    assert.equal(source.lines[0]?.comment, '');
    assert.match(source.lines[1]?.code ?? '', /if \(scheme\) \{/);
  });
});
