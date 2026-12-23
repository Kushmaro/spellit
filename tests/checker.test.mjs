import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWriting, splitText, matchEdits, revisedText, inlineEdit, loadPreferences, uncovered, LIMIT } from '../extension/checker.js';
import { addUsage, formatCost } from '../extension/usage.js';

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

test('locates a unique smart-quote match and limits the fix to whole changed words', () => {
  const text = '• Pricing isn’t mention anywhere.';
  const suggestion = edit("Pricing isn't mention anywhere", "Pricing isn't mentioned anywhere");
  const [match] = matchEdits(text, [suggestion]);
  assert.equal(match.original, 'mention');
  assert.equal(match.replacement, 'mentioned');
  assert.equal(text.slice(match.start, match.end), 'mention');
  assert.deepEqual(matchEdits(text + text, [suggestion]), []);
  const [exact] = matchEdits('She go home.', [edit('She go home', 'She goes home')]);
  assert.deepEqual(inlineEdit(exact), { ...edit('go', 'goes'), start: 4, end: 6 });
  const addition = { ...edit('she', 'she is'), start: 0, end: 3 };
  assert.deepEqual(inlineEdit(addition), addition);
});

test('a missing word only needs the adjacent word selected, even in a long sentence', () => {
  const text = 'Intro. Widget noticeably slower on the latest build.';
  const [match] = matchEdits(text, [edit(text.slice(7), 'Widget is noticeably slower on the latest build.')]);
  const change = inlineEdit(match);
  assert.deepEqual(change, { ...edit('noticeably', 'is noticeably'), start: 14, end: 24 });
  assert.equal(revisedText(text, [{ ...change, decision: 'accepted' }]), 'Intro. Widget is noticeably slower on the latest build.');
});

test('long passages round-trip without broken surrogate pairs', () => {
  const text = 'a'.repeat(3999) + '🍏' + 'Long. '.repeat(1700) + '\nLast.';
  const chunks = splitText(text);
  assert.ok(chunks.every(part => part.length <= 4000 && part.isWellFormed()));
  assert.equal(chunks.join(''), text);
});

test('Luna cost prices each input token once and includes generated tokens', () => {
  const first = addUsage(undefined, { input_tokens: 1000, output_tokens: 80 });
  assert.deepEqual(first, { input: 1000, output: 80, nanoUSD: 140000 });
  const total = addUsage(first, {
    input_tokens: 2000, input_tokens_details: { cached_tokens: 1000, cache_write_tokens: 400 },
    output_tokens: 60, output_tokens_details: { reasoning_tokens: 20 }
  });
  assert.deepEqual(total, { input: 3000, output: 140, nanoUSD: 290000 });
  assert.equal(formatCost(total.nanoUSD), '$0.00029');
  assert.equal(formatCost(0), '$0.00');
  assert.equal(formatCost(10), '<$0.000001');
  assert.equal(formatCost(2_000_000_000), '$2.00');
});

test('counts each reported response, including incomplete reviews, without saving text', async t => {
  const store = {};
  navigator.locks ??= { request: (_, callback) => callback() };
  chrome.storage = { local: { get: async () => ({ ...store }), set: async fields => Object.assign(store, fields) } };
  const replies = [success([]), { status: 200, data: { status: 'incomplete' } }];
  for (const reply of replies) reply.data.usage = { input_tokens: 350, output_tokens: 40 };
  t.mock.method(chrome.runtime, 'sendNativeMessage', () => replies.shift());
  await assert.rejects(run('long passage '.repeat(350)), /incomplete/);
  assert.deepEqual(store, { usage: { input: 700, output: 80, nanoUSD: 110000 } });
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

test('preferences constrain every request and filter disabled edits before overlap checks', async t => {
  const bodies = [];
  t.mock.method(chrome.runtime, 'sendNativeMessage', async (_, { body }) => {
    bodies.push(body);
    return success([edit('teh', 'that'), { ...edit('teh', 'the'), category: 'Spelling' }]);
  });
  const prefs = { types: ['Spelling'], target: 'Technical', dictionary: ['PrivateName'] };
  const review = await checkWriting('teh ' + 'x'.repeat(3996) + 'teh', 'test-account',
    new AbortController().signal, () => {}, prefs);
  assert.equal(bodies.length, 2);
  for (const body of bodies) {
    assert.deepEqual(body.text.format.schema.properties.edits.items.properties.category.enum, ['Spelling']);
    assert.match(body.instructions, /technical/i);
    assert.match(body.instructions, /every clear error/i);
    assert.doesNotMatch(JSON.stringify(body), /PrivateName|grammar|punctuation|clarity|\bTone (edit|\()/i);
    assert.match(body.instructions, /meaning, tone, language/);
  }
  assert.deepEqual(review.edits.map(e => e.replacement), ['the', 'the']);
  assert.equal(review.skipped, 0);
});

test('Tone sends its own strength and aims for the chosen target', async t => {
  const text = 'Teh report is late. You never listen and I am sick of it!';
  const harsh = 'You never listen and I am sick of it!';
  const soft = 'I feel unheard and would like us to fix this.';
  const sent = [];
  t.mock.method(chrome.runtime, 'sendNativeMessage', (_, { body }) => {
    sent.push(body);
    return success([{ ...edit('Teh', 'The'), category: 'Spelling' }, { ...edit(harsh, soft), category: 'Tone' }]);
  });
  const check = Tone => checkWriting(text, 'test-account', new AbortController().signal, () => {},
    { types: ['Spelling', 'Tone'], strength: { Clarity: 2, Tone }, target: 'Email' });
  const line = (body, type) => body.instructions.split('\n').find(row => row.startsWith('- ' + type));
  const lines = new Set();
  for (const level of [1, 2, 3]) {
    const { edits } = await check(level);
    assert.equal(revisedText(text, edits.map(item => ({ ...item, decision: 'accepted' }))), 'The report is late. ' + soft);
    lines.add(line(sent.at(-1), 'Tone'));
    assert.match(line(sent.at(-1), 'Spelling'), /clear error\. Skip optional/);
    assert.doesNotMatch(sent.at(-1).instructions, /undefined|meaning, tone/);
  }
  assert.equal(lines.size, 3);
  assert.match([...lines][0], /only insults/i);
  assert.match(sent.at(-1).instructions, /target voice is an email/);
  const voices = new Set();
  for (const target of ['Original', 'Casual', 'Email', 'Business', 'Technical', 'Academic', 'Persuasive']) {
    await checkWriting(text, 'test-account', new AbortController().signal, () => {}, { target });
    voices.add(sent.at(-1).instructions.match(/The target voice is .+/)[0]);
  }
  assert.equal(voices.size, 7);
  assert(![...voices].some(voice => voice.includes('undefined')));
});

test('Tone has its own list, and dismissing a rewrite brings back the fixes inside it', async t => {
  const harsh = 'Your an idiot and teh plan is bad.';
  let body;
  let answer = { tone: [{ original: harsh, replacement: 'The plan has problems.', reason: 'Insulting: softened.' }],
    edits: [{ ...edit('teh plan', 'the plan'), category: 'Spelling' }, { ...edit('Pleese', 'Please'), category: 'Spelling' }] };
  t.mock.method(chrome.runtime, 'sendNativeMessage', (_, message) => {
    body = message.body;
    const reply = success([]);
    reply.data.output[1].content[0].text = JSON.stringify(answer);
    return reply;
  });
  const check = types => checkWriting(harsh + ' Pleese fix it.', 'test-account', new AbortController().signal, () => {}, { types });
  const review = await check(['Spelling', 'Tone']);
  const shown = () => uncovered(review.edits).map(e => e.replacement);
  assert.deepEqual(shown(), ['The plan has problems.', 'Please']);
  const [rewrite, typo] = review.edits;
  rewrite.decision = 'accepted';
  assert.deepEqual(shown(), ['The plan has problems.', 'Please']);
  assert.equal(revisedText(harsh + ' Pleese fix it.', review.edits), 'The plan has problems. Pleese fix it.');
  rewrite.decision = 'dismissed';
  assert.deepEqual(shown(), ['The plan has problems.', 'the plan', 'Please']);
  typo.decision = 'accepted';
  assert.equal(revisedText(harsh + ' Pleese fix it.', review.edits), 'Your an idiot and the plan is bad. Pleese fix it.');
  assert.equal(review.skipped, 0);
  // The model writes fields in schema order, so tone must come first.
  assert.deepEqual(Object.keys(body.text.format.schema.properties), ['tone', 'edits']);
  answer = { tone: answer.tone };
  assert.equal((await check(['Tone'])).edits.length, 1);
  assert.deepEqual(body.text.format.schema.required, ['tone']);
  answer = { edits: [] };
  await check(['Spelling']);
  assert.deepEqual(body.text.format.schema.required, ['edits']);
});

test('a rewrite keeps the smaller fixes it covers, even when the model leaves the typo in', async t => {
  const text = 'You never read teh emails that was sent.';
  t.mock.method(chrome.runtime, 'sendNativeMessage', () => success([
    { ...edit('teh emails', 'the emails'), category: 'Spelling' },
    { ...edit('that was sent', 'I sent'), category: 'Clarity' },
    edit('was sent', 'were sent'),
    { ...edit(text, 'Please read teh emails that was sent.'), category: 'Tone' }
  ]));
  const { edits, skipped } = await run(text);
  assert.equal(skipped, 0);
  assert.deepEqual(uncovered(edits).map(e => e.replacement), ['Please read the emails I sent.']);
  edits[0].decision = 'dismissed';
  assert.deepEqual(uncovered(edits).slice(1).map(e => e.replacement), ['the emails', 'I sent']);
  edits.find(e => e.category === 'Clarity').decision = 'dismissed';
  assert.deepEqual(uncovered(edits).slice(1).map(e => e.replacement), ['the emails', 'I sent', 'were sent']);
});

test('upgrades sensitivity, style and types once, then respects turning Tone off', async () => {
  let store;
  navigator.locks ??= { request: (_, callback) => callback() };
  chrome.storage = { local: {
    get: async query => Array.isArray(query)
      ? Object.fromEntries(query.filter(key => key in store).map(key => [key, store[key]])) : { ...query, ...store },
    set: async fields => Object.assign(store, fields),
    remove: async keys => { for (const key of keys) delete store[key]; }
  } };
  const added = { linkedin: 'Social', github: 'Technical', notion: 'Original' };
  store = { sensitivity: 'Thorough', style: 'Professional', types: ['Spelling', 'Grammar'] };
  let prefs = await loadPreferences();
  assert.deepEqual(prefs.strength, { Clarity: 3, Tone: 2 });
  assert.deepEqual(prefs.types, ['Spelling', 'Grammar', 'Tone']);
  assert.deepEqual(prefs.targets, { docs: 'Business', gmail: 'Business', ...added });
  assert(!('sensitivity' in store) && !('style' in store));
  store.types = ['Spelling'];
  prefs = await loadPreferences();
  assert.deepEqual(prefs.types, ['Spelling']);
  // A profile that already has strengths only gains targets.
  store = { strength: { Clarity: 1, Tone: 3 }, style: 'Technical', types: ['Spelling'] };
  prefs = await loadPreferences();
  assert.deepEqual([prefs.strength, prefs.types, prefs.targets],
    [{ Clarity: 1, Tone: 3 }, ['Spelling'], { docs: 'Technical', gmail: 'Technical', ...added }]);
  // Early 1.10 builds had five levels for every type.
  store = { strength: { Spelling: 2, Grammar: 3, Punctuation: 3, Clarity: 4, Tone: 5 }, targets: { docs: 'Email', gmail: 'Casual' }, types: ['Tone'] };
  prefs = await loadPreferences();
  assert.deepEqual([prefs.strength, prefs.types, prefs.targets], [{ Clarity: 2, Tone: 3 }, ['Tone'], { docs: 'Email', gmail: 'Casual', ...added }]);
  store = {};
  prefs = await loadPreferences();
  assert.deepEqual(prefs.targets, { docs: 'Original', gmail: 'Original', ...added });
  assert.equal(prefs.types.length, 5);
  assert(Object.values(prefs.strength).every(level => level === 2));
});

test('suppresses new em dashes and double hyphens without blocking other corrections', async t => {
  const suggestions = [
    { ...edit('object - an', 'object—an'), category: 'Punctuation' },
    { ...edit('object - an', 'object -- an'), category: 'Clarity' },
    edit('object - an', 'object, an'),
    edit('low cost', 'low-cost'),
    edit('note—teh', 'note—the'),
    edit('teh--end', 'the--end'),
    edit('one—two three', 'one—two—three'), edit('x—y', 'x—extra—y')
  ];
  t.mock.method(chrome.runtime, 'sendNativeMessage', () => success(suggestions));
  const result = await run('Durable object - an entry point. low cost. note—teh. teh--end. one—two three. x—y.');
  assert.deepEqual(result.edits.map(e => e.replacement), ['object, an', 'low-cost', 'note—the', 'the--end']);
  assert.equal(result.skipped, 0);
});

test('dictionary protects whole terms and phrases but allows neighboring edits', async t => {
  t.mock.method(chrome.runtime, 'sendNativeMessage', () => success([
    edit('use Spellit', 'use Spell it'), edit('Spellit go', 'Spellit goes'),
    edit('C++', 'C'), edit('Leaf', 'Leave'), edit('Leafy', 'Leaves'), edit('hom', 'home')
  ]));
  const result = await checkWriting('use Spellit go C++ Blue Leaf and Leafy hom', 'test-account',
    new AbortController().signal, () => {}, { dictionary: ['spellit', 'C++', 'blue leaf', 'hom'] });
  assert.deepEqual(result.edits.map(e => e.replacement), ['Spellit goes', 'Leaves']);
  assert.equal(result.skipped, 0);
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
