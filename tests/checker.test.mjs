import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWriting, splitText, matchEdits, revisedText, LIMIT } from '../extension/checker.js';

const edit = (original, replacement) => ({ original, replacement, category: 'Grammar', reason: 'Fix' });
const success = edits => Response.json({
  status: 'completed',
  output: [{ type: 'reasoning' }, {
    type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }]
  }]
});
const run = (text, signal = new AbortController().signal) => checkWriting(text, 'sk-test', signal, () => {});

test('rejects repeated, stale, overlapping, multiline and unchanged edits', () => {
  const valid = edit('teh apple', 'the apple');
  const matches = matchEdits('teh apple\nteh pear', [
    edit('teh', 'the'), edit('banana', 'fruit'), valid, edit('apple', 'apples'),
    edit('pear', 'pear'), edit('pear', ''), edit('pear', 'two\nlines'), edit('apple\nteh', 'apple the')
  ]);
  assert.deepEqual(matches, [{ ...valid, start: 0, end: 9 }]);
});

test('applies only accepted edits in text order, preserving whitespace and Unicode', () => {
  const text = '🍐 He go.\n  This are rong. ';
  const edits = matchEdits(text, [edit('rong', 'wrong'), edit('go', 'goes'), edit('are', 'is')]);
  edits[0].decision = edits[2].decision = 'accepted';
  assert.equal(revisedText(text, edits), '🍐 He goes.\n  This are wrong. ');
  edits[1].decision = 'dismissed';
  assert.equal(revisedText(text, edits), '🍐 He goes.\n  This are wrong. ');
});

test('long passages round-trip without broken surrogate pairs', () => {
  const text = 'a'.repeat(3999) + '🍏' + 'Long. '.repeat(1700) + '\nLast.';
  const chunks = splitText(text);
  assert.ok(chunks.every(part => part.length <= 4000 && part.isWellFormed()));
  assert.equal(chunks.join(''), text);
});

test('sends bounded Luna requests with storage disabled and offsets later results', async t => {
  const first = 'Teh ' + 'a'.repeat(3500) + '\n';
  const second = 'Teh ' + 'b'.repeat(500);
  const inputs = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer sk-test');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gpt-6-luna');
    assert.equal(body.store, false);
    assert.equal(body.reasoning.effort, 'none');
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.type, 'json_schema');
    assert(!options.body.includes('sk-test'));
    inputs.push(body.input);
    return success([edit('Teh', 'The'), edit('missing', 'wrong')]);
  });
  const result = await run(first + second);
  assert.deepEqual(inputs, [first, second]);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.edits.map(e => e.start), [0, first.length]);
});

test('empty, oversized and cancelled checks make no requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail());
  await assert.rejects(run(' '), /40,000/);
  await assert.rejects(run('a'.repeat(LIMIT + 1)), /40,000/);
  await assert.rejects(run('test', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('cancellation stops subsequent requests', async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    controller.abort();
    return success([]);
  });
  await assert.rejects(run('abc '.repeat(1500), controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('authentication, quota, refusal and incomplete responses never look like clean writing', async t => {
  const responses = [
    new Response('sk-test', { status: 401 }),
    new Response(null, { status: 429 }),
    Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] }),
    Response.json({ status: 'incomplete' }),
    success([])
  ];
  t.mock.method(globalThis, 'fetch', () => responses.shift());
  await assert.rejects(run('Hi'), error => /API key/.test(error.message) && !error.message.includes('sk-test'));
  await assert.rejects(run('Hi'), /usage limit/);
  await assert.rejects(run('Hi'), /couldn’t review/);
  await assert.rejects(run('Hi'), /incomplete/);
  assert.deepEqual(await run('Hi'), { edits: [], skipped: 0 });
});
