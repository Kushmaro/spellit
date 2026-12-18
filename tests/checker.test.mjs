import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWriting, splitText, matchEdits, revisedText, LIMIT } from '../extension/checker.js';

const edit = (original, replacement) => ({ original, replacement, category: 'Grammar', reason: 'Fix' });
globalThis.chrome = { runtime: { sendNativeMessage: () => assert.fail('Unexpected native request') } };
const success = edits => ({ status: 200, data: {
  status: 'completed',
  output: [{ type: 'reasoning' }, {
    type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }]
  }]
} });
const run = (text, signal = new AbortController().signal) => checkWriting(text, 'test-account', signal, () => {});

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
  t.mock.method(chrome.runtime, 'sendNativeMessage', async (host, message) => {
    assert.equal(host, 'com.kushmaro.spellit');
    assert.equal(message.action, 'proofread');
    assert.equal(message.account, 'test-account');
    assert(!('key' in message));
    const { body } = message;
    assert.equal(body.model, 'gpt-6-luna');
    assert.equal(body.store, false);
    assert.equal(body.reasoning.effort, 'none');
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.type, 'json_schema');
    inputs.push(body.input);
    return success([edit('Teh', 'The'), edit('missing', 'wrong')]);
  });
  const result = await run(first + second);
  assert.deepEqual(inputs, [first, second]);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.edits.map(e => e.start), [0, first.length]);
});

test('empty, oversized and cancelled checks make no requests', async t => {
  const fetch = t.mock.method(chrome.runtime, 'sendNativeMessage', () => assert.fail());
  await assert.rejects(run(' '), /40,000/);
  await assert.rejects(run('a'.repeat(LIMIT + 1)), /40,000/);
  await assert.rejects(run('test', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('cancellation stops subsequent requests', async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(chrome.runtime, 'sendNativeMessage', () => {
    controller.abort();
    return success([]);
  });
  await assert.rejects(run('abc '.repeat(1500), controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('authentication, quota, refusal and incomplete responses never look like clean writing', async t => {
  const responses = [
    { status: 401 },
    { status: 429 },
    { status: 200, data: { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] } },
    { status: 200, data: { status: 'incomplete' } },
    success([])
  ];
  t.mock.method(chrome.runtime, 'sendNativeMessage', () => responses.shift());
  await assert.rejects(run('Hi'), error => /API key/.test(error.message) && !error.message.includes('sk-test'));
  await assert.rejects(run('Hi'), /usage limit/);
  await assert.rejects(run('Hi'), /couldn’t review/);
  await assert.rejects(run('Hi'), /incomplete/);
  assert.deepEqual(await run('Hi'), { edits: [], skipped: 0 });
});
