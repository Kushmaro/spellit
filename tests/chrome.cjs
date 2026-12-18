// Run with Playwright and its Chromium build installed. All sites are simulated.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');
const original = 'She write very well. I thnk it is clear.';

async function run() {
  const browser = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, viewport: { width: 360, height: 740 },
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    browser.setDefaultTimeout(5000);
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    const url = new URL('panel.html', worker.url()).href;
    let calls = 0;
    await browser.route('https://**/*', route => {
      const req = route.request();
      if (req.url() === 'https://docs.google.com/document/d/test/edit') {
        return route.fulfill({ contentType: 'text/html', body: `
          <iframe class="docs-texteventtarget-iframe"></iframe>
          <script>
            window.selected = ${JSON.stringify(original)};
            const doc = document.querySelector('iframe').contentDocument;
            doc.body.contentEditable = 'true';
            doc.addEventListener('copy', e => {
              e.clipboardData.setData('text/plain', window.selected);
              e.preventDefault();
            });
            doc.addEventListener('paste', e => {
              window.pasted = e.clipboardData.getData('text/plain');
              e.preventDefault();
            });
          </script>` });
      }
      if (req.url() !== 'https://api.openai.com/v1/responses') return route.abort();
      calls++;
      assert.equal(req.headers().authorization, 'Bearer sk-test');
      assert.equal(req.postDataJSON().input, original);
      const edits = [
        { original: 'write', replacement: 'writes', category: 'Grammar', reason: 'Use a singular verb with “she”.' },
        { original: 'thnk', replacement: 'think', category: 'Spelling', reason: 'Add the missing “i” in “think”.' }
      ];
      return route.fulfill({ json: { status: 'completed', output: [
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }] }
      ] } });
    });
    const panel = await browser.newPage();
    await panel.addInitScript(() => {
      navigator.clipboard.writeText = async value => { window.copied = value; };
    });
    const errors = [];
    panel.on('pageerror', e => errors.push(e.message));
    await panel.goto(url);
    async function screenshot(name) {
      if (process.env.SCREENSHOTS) await panel.screenshot({animations: 'disabled', path: path.join(process.env.SCREENSHOTS, name + '.png')});
    }
    await panel.click('#check');
    await panel.fill('#key', 'sk-test');
    await screenshot('connect');
    await panel.click('#save');
    await panel.reload();
    await panel.getByText('Check writing', {exact:true}).waitFor();
    await screenshot('start');
    const docs = await browser.newPage();
    await docs.goto('https://docs.google.com/document/d/test/edit');
    await panel.click('#import');
    await panel.waitForFunction(() => document.querySelector('#draft').value || !document.querySelector('#feedback').hidden);
    if (!await panel.inputValue('#draft')) throw new Error(await panel.textContent('#feedback'));
    assert.equal(await panel.inputValue('#draft'), original);
    assert.equal(calls, 0);
    await panel.click('#check');
    await panel.waitForSelector('article');
    assert.equal(calls, 1);
    assert.equal(await panel.locator('article').count(), 2);
    assert(await panel.isDisabled('#replace'));
    await screenshot('review');
    await panel.setViewportSize({ width: 280, height: 600 });
    assert(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot('narrow');
    await panel.setViewportSize({ width: 360, height: 740 });
    await panel.click('.dismiss');
    await panel.click('.accept');
    assert.equal(await panel.textContent('#preview'), 'She write very well. I think it is clear.');
    await panel.click('#undo');
    await panel.click('#undo');
    await panel.click('#acceptAll');
    await panel.click('#undo');
    assert.equal(await panel.textContent('#preview'), original);
    await panel.click('#acceptAll');
    await docs.evaluate(() => { window.selected = 'another sentence'; });
    await panel.click('#replace');
    await panel.getByText(/selection changed/).waitFor();
    assert.equal(await docs.evaluate(() => window.pasted), undefined);
    await screenshot('changed');
    await docs.evaluate(value => { window.selected = value; }, original);
    await panel.click('#replace');
    await panel.getByText(/Edit sent/).waitFor();
    assert.equal(await docs.evaluate(() => window.pasted), 'She writes very well. I think it is clear.');
    await panel.click('#edit');
    await panel.click('#clear');
    await panel.fill('#draft', original);
    await panel.click('#check');
    await panel.waitForSelector('article');
    assert(await panel.isHidden('#replace'));
    await panel.bringToFront();
    await panel.click('#acceptAll');
    await panel.click('#copy');
    await panel.getByText('Copied with accepted changes.').waitFor();
    assert.equal(await panel.evaluate(() => window.copied), 'She writes very well. I think it is clear.');
    await panel.click('#settings');
    await panel.click('#forget');
    assert.equal(await panel.evaluate(async () => (await chrome.storage.session.get('apiKey')).apiKey), undefined);
    assert.deepEqual(errors, []);
    console.log('Chrome extension flow passed.');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
