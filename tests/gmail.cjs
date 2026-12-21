const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');

// Use the message body attributes from Gmail's compose window. No account,
// network, or real messages are involved.
const editor = 'class="Am aiL Al editable LW-avf tS-tW" contenteditable="true" g_editable="true" role="textbox" aria-multiline="true"';
const html = `<!doctype html>
<style>body {font:16px/1.6 Arial} .editable{position:relative;z-index:2000;border:1px solid grey;width:400px;padding:12px;margin:12px}</style>
<div id="inbox">Private inbox message</div>
<input id="subject" placeholder="Subject">
<div role="textbox" contenteditable="true" id="chat"></div>
<div ${editor} id="compose"><div id="intro">Prior paragraph</div><div id="line"><b>She</b> <i>go</i></div><div class="gmail_signature" data-smartmail="gmail_signature">Signature</div><div class="gmail_quote"><blockquote>Original message</blockquote></div></div>
<template><div ${editor} id="reply"><div id="response"><br></div><div class="gmail_attr">On Monday someone wrote</div><blockquote>Private reply history</blockquote></div></template>`;

async function run() {
  const b = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    b.setDefaultTimeout(5000);
    const sw = b.serviceWorkers()[0] || await b.waitForEvent('serviceworker');
    await sw.evaluate(async () => {
      self.inputs = [];
      chrome.runtime.sendNativeMessage = async (host, message) => {
        if (host !== 'com.kushmaro.spellit' || message.action !== 'proofread') throw Error();
        const text = message.body.input;
        self.inputs.push(text);
        self.instructions = message.body.instructions;
        if (self.delay) await new Promise(resolve => { self.resume = resolve; });
        const edits = [
          { original: 'go', replacement: 'goes', category: 'Grammar', reason: 'Use the singular verb.' },
          { original: 'hom', replacement: 'home', category: 'Spelling', reason: 'Add the final e.' }
        ].filter(e => text.split(' ').includes(e.original));
        if (text.includes('You never go')) edits.push({ original: 'You never go hom early!',
          replacement: 'I would love you to come home earlier.', category: 'Tone', reason: 'Too accusatory: softened.' });
        if (text.includes('You never listen')) edits.push({ original: 'You never listen and this is awful!',
          replacement: 'I feel unheard and would like to fix this.', category: 'Tone', reason: 'Use a calmer opening.' });
        return { status: 200, data: { status: 'completed', usage: { input_tokens: 120, output_tokens: 24 },
          output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }] }] } };
      };
      await chrome.storage.local.set({ account: 'test-account' });
    });
    const inputs = () => sw.evaluate(() => self.inputs);
    await b.route('https://**/*', route => route.fulfill({ contentType: 'text/html', body: html }));
    const panel = await b.newPage();
    await panel.addInitScript(() => {
      chrome.runtime.sendNativeMessage = async () => ({ connected: true });
    });
    await panel.goto(new URL('panel.html', sw.url()).href);
    const page = await b.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://mail.google.com/mail/u/0/#inbox');
    const marks = page.locator('#spellit-inline .line');
    const popup = page.locator('#spellit-inline .card');
    const select = id => page.evaluate(selector => {
      const node = document.querySelector(selector);
      node.closest('[contenteditable]')?.focus();
      const range = document.createRange();
      range.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, id);
    await page.fill('#subject', 'Private subject');
    await page.evaluate(() => document.getElementById('subject').addEventListener('keydown', event => {
      if (event.key !== 's') return;
      window.subjectShortcut = !event.defaultPrevented;
      event.preventDefault();
    }));
    await page.keyboard.press('Meta+s');
    assert.equal(await page.evaluate(() => window.subjectShortcut), true);
    await page.fill('#chat', 'Private chat');
    await select('#compose blockquote');
    await page.keyboard.type('Private quote');
    await page.waitForTimeout(1400);
    assert.deepEqual(await inputs(), []);
    await select('#line i');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type(' hom', { delay: 30 });
    await page.evaluate(() => document.getElementById('compose').insertAdjacentHTML('beforeend', '<div>Inserted by Gmail</div>'));
    await marks.first().waitFor();
    assert.deepEqual(await inputs(), ['She go hom']);
    assert.equal(await marks.count(), 2);
    assert.equal(await page.locator('#compose #spellit-inline').count(), 0);
    await marks.first().hover();
    await popup.locator('ins').waitFor();
    assert.equal(await popup.locator('.fix').textContent(), 'She goes hom');
    assert.equal(await popup.locator('ins').textContent(), 'goes');
    assert.equal((await inputs()).length, 1);
    assert.deepEqual(await popup.locator('kbd').allTextContents(), ['⌘S', '⌘D']);
    await page.keyboard.press('Meta+s');
    await page.waitForFunction(() => document.getElementById('line').innerText === 'She goes hom');
    assert.equal(await page.innerText('#line b'), 'She');
    assert.equal(await page.innerText('#compose .gmail_signature'), 'Signature');
    assert.equal(await page.innerText('#compose blockquote'), 'Private quote');
    await marks.nth(1).waitFor({ state: 'detached' });
    await marks.first().click();
    await page.keyboard.press('Meta+d');
    await marks.first().waitFor({ state: 'detached' });
    assert.equal(await page.innerText('#line'), 'She goes hom');
    assert.equal((await inputs()).length, 1);
    await page.keyboard.press('Meta+z');
    await page.waitForFunction(() => document.getElementById('line').innerText === 'She go hom');
    await page.evaluate(() => document.body.append(document.querySelector('template').content.cloneNode(true)));
    await page.click('#response');
    await page.keyboard.type('We go hom');
    await marks.nth(1).waitFor();
    assert.deepEqual(await inputs(), ['She go hom', 'We go hom']);
    assert.equal(await panel.textContent('#sent'), '240');

    // Selection replacement must be bound to the exact draft, even when
    // two compose windows contain the same selected text.
    await select('#response');
    await panel.click('#import');
    await panel.locator('#origin').filter({ hasText: /^Gmail$/ }).waitFor();
    assert.equal(await panel.inputValue('#draft'), 'We go hom');
    const source = await panel.evaluate(async () => (await import('./docs.js')).readSelection());
    await page.evaluate(() => { document.getElementById('line').textContent = 'We go hom'; });
    await select('#line');
    const replace = () => panel.evaluate(async source => {
      try {
        await (await import('./docs.js')).replaceSelection(source, 'We go home');
        return 'sent';
      } catch (e) { return e.message; }
    }, source);
    assert.match(await replace(), /selection changed/);
    await select('#response');
    assert.equal(await replace(), 'sent');
    assert.equal(await page.innerText('#response'), 'We go home');
    assert.equal(await page.innerText('#line'), 'We go hom');
    assert.equal(await page.innerText('#reply blockquote'), 'Private reply history');
    for (const selector of ['#inbox', '#compose .gmail_signature', '#reply blockquote']) {
      await select(selector);
      const rejected = await panel.evaluate(async () => {
        try { await (await import('./docs.js')).readSelection(); return false; }
        catch { return true; }
      });
      assert(rejected);
    }
    await sw.evaluate(() => chrome.storage.local.set({ live: false }));
    await page.waitForTimeout(150);
    await select('#response');
    await page.keyboard.type('New hom');
    await page.waitForTimeout(1400);
    assert.equal((await inputs()).length, 2);
    await page.keyboard.press('Meta+s');
    await marks.first().waitFor();
    assert.equal((await inputs()).at(-1), 'New hom');
    await select('#compose .gmail_signature');
    await page.keyboard.press('Meta+s');
    await popup.getByText(/Select one paragraph/).waitFor();
    await select('#reply blockquote');
    await page.keyboard.press('Meta+s');
    await popup.getByText(/Select one paragraph/).waitFor();
    assert.equal((await inputs()).length, 3);
    await select('#line');
    await page.evaluate(() => getSelection().setBaseAndExtent(
      document.getElementById('intro').firstChild, 0, document.getElementById('line').firstChild, 2));
    await page.keyboard.press('Meta+s');
    await popup.getByText(/Select one paragraph/).waitFor();
    assert.equal((await inputs()).length, 3);
    await page.evaluate(() => getSelection().setBaseAndExtent(
      document.getElementById('line').firstChild, 3, document.getElementById('line').firstChild, 5));
    await page.keyboard.press('Meta+s');
    await marks.nth(1).waitFor();
    assert.equal((await inputs()).at(-1), 'We go hom');
    assert.equal(await page.evaluate(() => getSelection().toString()), 'go');
    await select('#response');
    await page.keyboard.press('ArrowRight');
    await sw.evaluate(() => chrome.storage.local.set({ live: true }));
    await page.waitForTimeout(150);
    await sw.evaluate(() => { self.delay = true; });
    await page.keyboard.type(' go');
    await page.keyboard.press('Meta+s');
    await popup.getByText('Checking paragraph…').waitFor();
    await page.waitForTimeout(1500);
    assert.equal((await inputs()).length, 5);
    await page.keyboard.type('es');
    await sw.evaluate(() => { self.delay = false; self.resume(); });
    await page.waitForTimeout(300);
    assert.equal(await marks.count(), 0);
    await page.evaluate(() => document.getElementById('reply').remove());
    await page.waitForTimeout(1300);
    assert.equal((await inputs()).length, 5);
    await sw.evaluate(() => chrome.storage.local.set({ gmail: false }));
    await page.waitForTimeout(150);
    await select('#line');
    await page.keyboard.type('We go hom');
    await page.keyboard.press('Meta+s');
    await page.waitForTimeout(1400);
    assert.equal((await inputs()).length, 5);
    await sw.evaluate(() => chrome.storage.local.set({ gmail: true, docs: false, dictionary: ['hom'] }));
    await page.waitForTimeout(150);
    await page.keyboard.press('Meta+s');
    await marks.first().waitFor();
    assert.deepEqual(await marks.evaluateAll(nodes => nodes.map(n => n.ariaLabel)), ['Grammar · go']);
    await sw.evaluate(() => chrome.storage.local.set({ types: ['Spelling'], dictionary: [] }));
    await marks.first().waitFor({ state: 'detached' });
    await page.keyboard.press('Meta+s');
    await marks.first().waitFor();
    assert.deepEqual(await marks.evaluateAll(nodes => nodes.map(n => n.ariaLabel)), ['Spelling · hom']);

    // A softer tone replaces a whole sentence, not one word.
    await sw.evaluate(() => chrome.storage.local.set({
      types: ['Spelling', 'Tone'], targets: { docs: 'Technical', gmail: 'Email' }
    }));
    await page.waitForTimeout(150);
    await select('#line');
    await page.keyboard.type('You never listen and this is awful! Send it Friday.');
    await marks.first().waitFor();
    assert.match(await marks.first().getAttribute('aria-label'), /^Tone · You never listen/);
    assert.match(await sw.evaluate(() => self.instructions), /target voice is an email/);
    await marks.first().hover();
    await popup.locator('ins').waitFor();
    assert.match(await popup.locator('.fix').textContent(), /^I feel unheard and would like to fix this\./);
    await page.keyboard.press('Meta+s');
    await page.waitForFunction(() => document.getElementById('line').innerText ===
      'I feel unheard and would like to fix this. Send it Friday.');

    // Dismissing a rewrite keeps the spelling fix that it covered.
    await select('#line');
    await page.keyboard.type('You never go hom early!');
    await marks.first().waitFor();
    assert.match((await marks.evaluateAll(nodes => nodes.map(n => n.ariaLabel))).join(), /^Tone · [^,]+$/);
    await marks.first().click();
    await page.keyboard.press('Meta+d');
    await page.locator('#spellit-inline [aria-label="Spelling · hom"]').waitFor();
    assert.equal(await marks.count(), 1);
    await marks.first().click();
    await page.keyboard.press('Meta+s');
    await page.waitForFunction(() => document.getElementById('line').innerText === 'You never go home early!');
    await marks.first().waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log('Gmail live checks, exclusions, formatting, undo, usage, draft isolation and stale results passed.');
  } finally { await b.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
