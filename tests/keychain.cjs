// Test the native protocol with an isolated account. No real API key or network.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const executable = process.argv[2] || path.join(process.env.HOME, 'Library/Application Support/Spellit/spellit-keychain');
const account = randomUUID();

function native(action, fields = {}, origin = 'chrome-extension://' + 'a'.repeat(32) + '/') {
  const json = Buffer.from(JSON.stringify({ action, account, ...fields }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(json.length);
  const result = spawnSync(executable, [origin], { input: Buffer.concat([length, json]), timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stderr.length, 0);
  assert.equal(result.stdout.readUInt32LE(), result.stdout.length - 4);
  assert(!result.stdout.includes('sk-test'));
  return JSON.parse(result.stdout.subarray(4));
}

assert.deepEqual(native('status'), { connected: false });
try {
  assert.deepEqual(native('save', { key: 'sk-test-one' }), { ok: true });
  assert.deepEqual(native('status'), { connected: true });
  assert.deepEqual(native('save', { key: 'sk-test-two' }), { ok: true });
  assert.deepEqual(native('read'), { error: 'invalid' });
  assert.deepEqual(native('forget', {}, 'https://docs.google.com/'), { error: 'invalid' });
  assert.deepEqual(native('proofread', { body: { model: 'other' } }), { error: 'invalid' });
  assert.deepEqual(native('save', { key: '' }), { error: 'invalid' });
  assert.deepEqual(native('status'), { connected: true });
} finally {
  assert.deepEqual(native('forget'), { ok: true });
}
assert.deepEqual(native('status'), { connected: false });
console.log('Native Keychain creation, verified update, access checks and removal passed.');
