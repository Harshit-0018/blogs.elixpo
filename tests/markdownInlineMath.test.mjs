import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareInlineMath } from '../src/utils/markdownInlineMath.js';

const text = (text, styles = {}) => ({ type: 'text', text, styles });
const equation = latex => ({ type: 'inlineEquation', props: { latex } });
const link = { type: 'link', href: 'https://example.org', content: [text('guide')] };
const input = String.raw`\(F=ma\)`;

test('math preserves links, styled neighbors and formatting inside a split run', () => {
  const math = prepareInlineMath(input);
  const bold = { bold: true };
  const italic = text('mass', { italic: true });
  const content = [link, text('Force ' + math.content + ' and ', bold), italic];
  const [block] = math.restore([{ type: 'paragraph', content }]);
  assert.deepEqual(block.content, [link, text('Force ', bold), equation('F=ma'), text(' and ', bold), italic]);
});

test('adjacent equations in a nested list keep their order', () => {
  const math = prepareInlineMath(String.raw`\( x \)\(y\)`);
  const child = { type: 'bulletListItem', content: [text(math.content)] };
  const [parent] = math.restore([{ children: [child] }]);
  assert.deepEqual(parent.children[0].content, [equation('x'), equation('y')]);
  assert.equal(child.content.length, 1);
});

test('code examples and link labels preserve literal math delimiters', () => {
  const math = prepareInlineMath(input);
  const [code, para] = math.restore([
    { type: 'codeBlock', content: [text(math.content)] },
    { content: [text(math.content, { code: true }), { ...link, content: [text(math.content)] }] },
  ]);
  assert.deepEqual(code.content, [text(input)]);
  assert.deepEqual(para.content, [text(input, { code: true }), { ...link, content: [text(input)] }]);
});

test('ordinary text resembling a marker survives next to a real equation', () => {
  const literal = 'LATEXINLINEPLACEHOLDER0END ';
  const math = prepareInlineMath(literal + input);
  assert.deepEqual(math.restore([{ content: [text(math.content)] }])[0].content,
    [text(literal), equation('F=ma')]);
});

test('table cells retain links and column metadata', () => {
  const math = prepareInlineMath(input);
  const cell = { type: 'tableCell', props: { colspan: 2 }, content: [link, text(math.content)] };
  const content = { type: 'tableContent', rows: [{ cells: [cell, [text(math.content)]] }] };
  const [table] = math.restore([{ content }]);
  assert.deepEqual(table.content.rows[0].cells, [
    { ...cell, content: [link, equation('F=ma')] }, [equation('F=ma')],
  ]);
});

test('documents without inline math pass through unchanged', () => {
  const blocks = [{ content: [link] }];
  assert.equal(prepareInlineMath('plain').restore(blocks), blocks);
});
