const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');

// A local canvas-editor fixture using the paragraph and clipboard markup
// exposed by Google Docs. The text editor receives real browser key presses.
const fixture = `<!doctype html>
<style>
  body { margin: 0 }
  .kix-appview-editor { height: 480px; overflow: auto }
  .page { height: 1200px; position: relative }
  iframe { position: absolute; top: 0; width: 10px; height: 10px; opacity: 0 }
</style>
<div class="kix-appview-editor"><div class="page">
  <div class="kix-canvas-tile-text">
    <svg width="650" height="380">
      <g role="paragraph"><rect x="100" y="130" width="240" height="20" fill="none" aria-label="Private untouched text"/></g>
      <g role="paragraph">
        <rect x="100" y="200" width="40" height="20" fill="none" data-font-css="16px monospace" aria-label="She "/>
        <rect id="line" x="140" y="200" height="20" fill="none" data-font-css="16px monospace"/>
      </g>
    </svg>
  </div>
  <div class="kix-cursor-caret" style="position:absolute;top:200px;height:20px"></div>
</div></div>
<iframe class="docs-texteventtarget-iframe"></iframe>
<script>
  const frame = document.querySelector('iframe').contentDocument;
  frame.body.contentEditable = 'true';
  const page = document.querySelector('.page');
  let line = document.querySelector('#line');
  let value = '';
  let start, end;
  const offset = event => Math.round((event.clientX - Number(line.getAttribute('x'))) / 10);
  page.onmousedown = event => { start = offset(event); };
  page.onmouseup = event => { end = offset(event); };
  function render() {
    line.setAttribute('aria-label', value);
    line.setAttribute('width', value.length * 10);
  }
  frame.addEventListener('keydown', event => {
    if (event.metaKey && event.key === 'd') {
      if (!event.defaultPrevented) window.bookmarks = (window.bookmarks || 0) + 1;
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (event.metaKey && event.key === 's') {
      window.saved = true;
      return;
    }
    if (event.key.length === 1) value += event.key;
    if (event.key === 'Backspace') value = value.slice(0, -1);
    render();
  });
  frame.addEventListener('beforeinput', event => {
    if (event.inputType !== 'insertText') return;
    event.preventDefault();
    if (window.editOther) {
      document.querySelector('rect').setAttribute('aria-label', event.data);
      return;
    }
    value += event.data;
    render();
  });
  frame.addEventListener('copy', event => {
    event.clipboardData.setData('text/plain', window.selectionText ?? (window.mismatch ? 'stale' : value.slice(start, end)));
    event.preventDefault();
  });
  frame.addEventListener('paste', event => {
    window.pastes = (window.pastes || 0) + 1;
    if (window.pasteMode !== 'uncanceled') event.preventDefault();
    if (window.pasteMode === 'ignored') return;
    value = value.slice(0, start) + event.clipboardData.getData('text/plain') + value.slice(end);
    if (window.pasteMode === 'slow') {
      window.selectionText = '';
      setTimeout(render, 2500);
    } else render();
  });
  frame.body.focus();
</script>`;

async function run() {
  const b = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    b.setDefaultTimeout(6000);
    const sw = b.serviceWorkers()[0] || await b.waitForEvent('serviceworker');
    await sw.evaluate(async () => {
      self.inputs = [];
      chrome.runtime.sendNativeMessage = async (host, message) => {
        if (host !== 'com.kushmaro.spellit' || message.action !== 'proofread' || message.account !== 'test-account') throw Error();
        const { input } = message.body;
        self.inputs.push(input);
        if (self.delay) await new Promise(resolve => { self.resume = resolve; });
        const edits = [
          { original: 'go', replacement: 'goes', category: 'Grammar', reason: 'Use the singular verb.' },
          { original: 'hom', replacement: 'home', category: 'Spelling', reason: 'Check the spelling.' }
        ].filter(e => input.split(' ').includes(e.original));
        if (input.includes('mention anywhere')) edits.push({
          original: "pricing isn't mention anywhere", replacement: "pricing isn't mentioned anywhere",
          category: 'Grammar', reason: 'Use the past participle after “isn’t”.'
        });
        const usage = { input_tokens: 400, output_tokens: 100 };
        return { status: 200, data: {status: 'completed', usage, output: [
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }] }
        ]} };
      };
      await chrome.storage.local.set({ account: 'test-account' });
    });
    const inputs = () => sw.evaluate(() => self.inputs);
    await b.route('https://**/*', route => route.fulfill({ contentType: 'text/html', body: fixture }));
    const doc = await b.newPage();
    await doc.goto('https://docs.google.com/document/d/test/edit');
    const lines = doc.locator('#spellit-inline .line');
    const card = doc.locator('#spellit-inline .card');
    await doc.waitForSelector('#spellit-inline', { state: 'attached' });
    assert.equal(await doc.evaluate(() => window._docs_annotate_canvas_by_ext), 'spellit');
    await doc.waitForTimeout(1400);
    assert.deepEqual(await inputs(), []);
    const focus = () => doc.evaluate(() => document.querySelector('iframe').contentDocument.body.focus());
    await focus();
    await doc.keyboard.type('go hom', { delay: 50 });
    await lines.first().waitFor();
    assert.deepEqual(await inputs(), ['She go hom']);
    assert.equal(await lines.count(), 2);
    const box = await lines.first().boundingBox();
    assert(Math.abs(box.x - 140) < 1 && Math.abs(box.width - 20) < 1);
    await doc.evaluate(() => { document.querySelector('.kix-appview-editor').scrollTop = 90; });
    await doc.waitForFunction(() => document.querySelector('#spellit-inline').shadowRoot.querySelector('.line')?.getBoundingClientRect().y < 150);
    await doc.evaluate(() => { window.mismatch = true; });
    await lines.first().click();
    await doc.keyboard.press('Meta+s');
    await card.getByText('Copy fix').waitFor();
    assert.equal(await doc.evaluate(() => window.pastes), undefined);
    await doc.keyboard.press('Meta+d');
    assert.equal(await doc.evaluate(() => window.bookmarks), 1);
    await doc.evaluate(() => { window.mismatch = false; });
    await card.getByText('Close').click();
    await lines.first().click();
    await card.getByText('Accept').click();
    await doc.waitForFunction(() => document.getElementById('line').getAttribute('aria-label') === 'goes hom');
    assert.equal(await doc.evaluate(() => window.pastes), 1);
    await doc.locator('[aria-label="Spelling · hom"]').waitFor();
    assert.equal(await lines.count(), 1);
    assert(Math.abs((await lines.first().boundingBox()).x - 190) < 1);
    await lines.first().click();
    await doc.keyboard.press('Meta+d');
    await lines.first().waitFor({ state: 'detached' });
    assert.equal(await doc.evaluate(() => window.bookmarks), 1);
    assert.equal(await doc.getAttribute('#line', 'aria-label'), 'goes hom');
    await doc.keyboard.press('Meta+d');
    assert.equal(await doc.evaluate(() => window.bookmarks), 2);
    assert.equal((await inputs()).length, 1);
    const panel = await b.newPage();
    await panel.addInitScript(() => {
      chrome.runtime.sendNativeMessage = async () => ({ connected: true });
    });
    await panel.goto(new URL('panel.html', sw.url()).href);
    await panel.getByText('Check writing', { exact: true }).waitFor();
    assert.deepEqual(await panel.locator('#usage dd').allTextContents(), ['400', '100', '$0.00009']);
    await doc.bringToFront();
    await sw.evaluate(() => { self.delay = true; });
    await focus();
    await doc.keyboard.type(' go');
    await doc.waitForTimeout(1500);
    assert.equal((await inputs()).length, 2);
    await doc.keyboard.type('es');
    await sw.evaluate(() => { self.delay = false; self.resume(); });
    await doc.waitForTimeout(400);
    assert.equal(await lines.count(), 0);
    await sw.evaluate(() => chrome.storage.local.set({ live: false }));
    await doc.waitForTimeout(150);
    await doc.keyboard.type(' go');
    await doc.waitForTimeout(1400);
    assert.equal((await inputs()).length, 2);
    await sw.evaluate(() => chrome.storage.local.set({ live: true }));
    await doc.waitForTimeout(150);
    await doc.keyboard.type(' now');
    await lines.first().waitFor();
    assert.deepEqual(await panel.locator('#usage dd').allTextContents(), ['1,200', '300', '$0.00027']);

    await sw.evaluate(() => chrome.storage.local.set({ live: false }));
    await lines.first().waitFor({ state: 'detached' });
    await doc.evaluate(() => { window.selectionText = 'untouched'; });
    await doc.keyboard.press('Meta+s');
    await card.getByText('No suggestions for this paragraph.').waitFor();
    assert.equal((await inputs()).at(-1), 'Private untouched text');
    await doc.evaluate(() => { window.selectionText = 'untouched text\nShe'; });
    await doc.keyboard.press('Meta+s');
    await card.getByText(/Select one paragraph/).waitFor();
    assert.equal((await inputs()).length, 4);
    await doc.evaluate(() => { window.selectionText = ''; });
    await doc.keyboard.press('Meta+s');
    await lines.first().waitFor();
    assert.equal((await inputs()).at(-1), 'She goes hom goes go now');
    assert.equal(await doc.evaluate(() => window.saved), undefined);
    await sw.evaluate(() => chrome.storage.local.remove('account'));
    await lines.first().waitFor({ state: 'detached' });
    await doc.keyboard.press('Meta+s');
    assert.equal(await doc.evaluate(() => window.saved), true);
    assert.equal((await inputs()).length, 5);

    // Cancellation and canvas updates are independent of whether Docs edited the text.
    await sw.evaluate(() => chrome.storage.local.set({ account: 'test-account', live: true }));
    const warnings = [];
    for (const mode of ['uncanceled', 'slow', 'ignored']) {
      await doc.reload();
      await doc.waitForSelector('#spellit-inline', { state: 'attached' });
      await doc.evaluate(mode => { window.pasteMode = mode; }, mode);
      await focus();
      await doc.keyboard.type('go hom', { delay: 50 });
      await lines.first().waitFor();
      await lines.first().click();
      await card.getByText('Accept').click();
      await doc.waitForFunction(() => window.pastes === 1);
      if (mode === 'ignored') {
        await card.getByText('Copy fix').waitFor();
        assert.equal(await doc.getAttribute('#line', 'aria-label'), 'go hom');
      } else {
        await doc.waitForTimeout(2100);
        if (await card.getByText('Copy fix').isVisible()) warnings.push(mode);
        await doc.waitForFunction(() => document.getElementById('line').getAttribute('aria-label') === 'goes hom');
      }
      assert.equal(await doc.evaluate(() => window.pastes), 1);
    }
    assert.deepEqual(warnings, [], 'Successful fixes must not show the copy fallback');

    // A formatted list item with a soft wrap. Docs copies the list marker
    // and a tab, while the canvas annotations only contain the paragraph.
    await doc.reload();
    await doc.waitForSelector('#spellit-inline', { state: 'attached' });
    const heading = 'Friction points and one thing that delighted you: ';
    const sentence = 'pricing isn’t mention anywhere.';
    const sample = sentence + ' Had to ask my agent.';
    const count = (await inputs()).length;
    await doc.evaluate(heading => {
      const label = document.querySelector('#line').previousElementSibling;
      label.setAttribute('aria-label', heading);
      label.setAttribute('data-font-css', 'bold 16px monospace');
      label.setAttribute('width', 490);
      label.nextElementSibling.setAttribute('x', 100);
      label.nextElementSibling.setAttribute('y', 226);
      document.querySelector('.kix-cursor-caret').style.top = '226px';
    }, heading);
    await focus();
    await doc.keyboard.insertText(sample);
    await doc.evaluate(() => { document.querySelector('.kix-cursor-caret').style.top = '130px'; });
    await lines.first().waitFor();
    assert.deepEqual((await inputs()).slice(count), [heading + sample]);
    assert.equal(await lines.first().getAttribute('aria-label'), 'Grammar · mention');
    assert.equal(await lines.first().evaluate(line => getComputedStyle(line).borderBottomColor), 'rgb(81, 66, 202)');
    const selected = '•\t' + heading + sample;
    await doc.evaluate(text => { window.selectionText = text; }, selected);
    await doc.keyboard.press('Meta+s');
    await doc.waitForTimeout(250);
    assert.equal(await card.getByText(/Select one paragraph/).count(), 0);
    assert.equal((await inputs()).length, count + 1);
    await doc.evaluate(() => { delete window.selectionText; });
    const mark = await lines.first().boundingBox();
    await doc.mouse.move(mark.x + 12, mark.y - 6);
    await card.locator('.fix').waitFor();
    assert.equal(await card.locator('.fix').textContent(), heading + 'pricing isn’t mentioned anywhere.');
    assert.equal(await card.locator('ins').textContent(), 'mentioned');
    if (process.env.SCREENSHOTS) await card.screenshot({path: path.join(process.env.SCREENSHOTS, 'sentence.png')});
    await doc.mouse.move(50, 30);
    await card.locator('.fix').waitFor({ state: 'detached' });
    await lines.first().hover();
    await card.locator('.fix').waitFor();
    await doc.keyboard.press('Meta+s');
    await doc.waitForFunction(() => document.getElementById('line').getAttribute('aria-label').includes('mentioned'));
    assert.equal(await doc.getAttribute('#line', 'aria-label'), sample.replace('mention', 'mentioned'));
    assert.equal(await doc.evaluate(() => window.pastes), 1);
    assert.equal((await inputs()).length, count + 1);
    await doc.evaluate(() => { document.querySelector('.kix-cursor-caret').style.top = '226px'; });
    await focus();
    await doc.keyboard.insertText(' He go home.');
    await lines.first().waitFor();
    assert.deepEqual((await inputs()).slice(count + 1), ['He go home.']);
    await lines.first().hover();
    await card.locator('.fix').waitFor();
    assert.equal(await card.locator('.fix').textContent(), 'He goes home.');
    await card.getByText('Accept').click();
    await doc.waitForFunction(() => document.getElementById('line').getAttribute('aria-label').endsWith(' He goes home.'));

    // Continue in another paragraph while the original request is in flight.
    await doc.reload();
    await doc.waitForSelector('#spellit-inline', { state: 'attached' });
    await sw.evaluate(() => { self.delay = true; });
    await focus();
    await doc.keyboard.type('go home.', { delay: 50 });
    await doc.waitForTimeout(1500);
    assert.equal((await inputs()).at(-1), 'She go home.');
    await doc.evaluate(() => {
      window.editOther = true;
      document.querySelector('.kix-cursor-caret').style.top = '130px';
    });
    await doc.keyboard.insertText('New paragraph.');
    await sw.evaluate(() => { self.delay = false; self.resume(); });
    await lines.first().hover();
    await card.locator('.fix').waitFor();
    assert.equal(await card.locator('.fix').textContent(), 'She goes home.');
    await doc.evaluate(() => {
      const group = document.querySelector('#line').parentElement;
      group.replaceWith(group.cloneNode(true));
      line = document.querySelector('#line');
    });
    await card.getByText('Accept').click();
    await doc.waitForFunction(() => window.pastes === 1);
    assert.equal(await doc.getAttribute('#line', 'aria-label'), 'goes home.');
    console.log('Live checking, positioning, dismissal, verified paste, stale responses and pause/resume passed.');
  } finally { await b.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
