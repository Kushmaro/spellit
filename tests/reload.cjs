const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const src = path.resolve(__dirname, '../extension');

// Run real unpacked extension reloads with a disposable copy so the test
// can also exercise upgrading from a previous build.
async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spellit-update-'));
  fs.cpSync(process.env.SPELLIT_PREVIOUS || src, dir, { recursive: true });
  const b = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--load-extension=' + dir]
  });
  try {
    b.setDefaultTimeout(6000);
    let worker = b.serviceWorkers()[0] || await b.waitForEvent('serviceworker');
    // Chrome disables unpacked extensions on reload outside developer mode.
    const extensions = await b.newPage();
    await extensions.goto('chrome://extensions/');
    const developer = extensions.locator('extensions-toolbar #devMode');
    if (!(await developer.evaluate(el => el.checked))) await developer.click();
    const reload = extensions.locator('extensions-item').filter({ hasText: 'Spellit' }).locator('#dev-reload-button');
    await worker.evaluate(() => chrome.storage.local.set({ account: 'test-account', live: false }));
    const doc = await b.newPage();
    const mail = await b.newPage();
    const sheets = await b.newPage();
    const secondMail = await b.newPage();
    const secondDoc = await b.newPage();
    let loads = 0;
    await b.route('https://**/*', route => {
      loads++;
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <div class="kix-appview-editor" style="height:120px">
          <svg class="kix-canvas-tile-text"><g role="paragraph">
            <rect x="10" y="12" width="100" height="20" aria-label="She go home."/>
          </g></svg>
          <div class="kix-cursor-caret" style="position:absolute;top:12px;height:20px"></div>
        </div>
        <iframe class="docs-texteventtarget-iframe"></iframe>
        <div id="draft" class="Am Al editable" role="textbox" contenteditable="true">Unsaved draft.</div>
        <script>document.querySelector('iframe').contentDocument.body.contentEditable = 'true'</script>` });
    });
    await doc.goto('https://docs.google.com/document/d/test/edit');
    await mail.goto('https://mail.google.com/mail/u/0/#inbox');
    await sheets.goto('https://docs.google.com/spreadsheets/d/test/edit');
    await secondMail.goto('https://mail.google.com/mail/u/1/#inbox');
    await secondDoc.goto('https://docs.google.com/document/u/1/d/other/edit');
    const editors = [doc, mail, secondDoc, secondMail];
    for (const page of editors) await page.waitForSelector('#spellit-inline', { state: 'attached' });
    await mail.locator('#draft').click();
    await mail.keyboard.press('End');
    await mail.keyboard.type(' She go home.');
    await mail.keyboard.press('Shift+ArrowLeft');
    const loadsBefore = loads;
    fs.cpSync(src, dir, { recursive: true });

    for (let round = 0; round < 2; round++) {
      for (const page of editors) {
        await page.evaluate(() => { window.previous = document.querySelector('#spellit-inline'); });
      }
      await reload.click();
      for (const page of editors) {
        await page.waitForFunction(() => window.previous && !window.previous.isConnected &&
          document.querySelectorAll('#spellit-inline').length === 1);
      }
      worker = b.serviceWorkers()[0] || await b.waitForEvent('serviceworker');
      await worker.evaluate(() => {
        self.inputs = [];
        chrome.runtime.sendNativeMessage = async (_, { body }) => {
          self.inputs.push(body.input);
          const edits = [{ original: 'go', replacement: 'goes', category: 'Grammar', reason: 'Agreement' }];
          return { status: 200, data: { status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }] }] } };
        };
      });
      const inputs = () => worker.evaluate(() => self.inputs);
      assert.equal(await sheets.locator('#spellit-inline').count(), 0);
      assert.equal(loads, loadsBefore);
      assert.equal(await mail.innerText('#draft'), 'Unsaved draft. She go home.');
      assert.deepEqual(await inputs(), []);
      await mail.bringToFront();
      assert.equal(await mail.evaluate(() => document.activeElement.id), 'draft');
      assert.equal(await mail.evaluate(() => getSelection().toString()), '.');
      await mail.keyboard.press('Meta+s');
      await mail.locator('#spellit-inline .line').waitFor();
      await doc.bringToFront();
      await doc.evaluate(() => document.querySelector('iframe').contentDocument.body.focus());
      await doc.keyboard.press('Meta+s');
      await doc.locator('#spellit-inline .line').waitFor();
      await doc.locator('#spellit-inline .line').hover();
      await doc.locator('#spellit-inline ins').waitFor();
      await doc.keyboard.press('Meta+d');
      await doc.locator('#spellit-inline .line').waitFor({ state: 'detached' });
      assert.deepEqual(await inputs(), ['Unsaved draft. She go home.', 'She go home.']);
    }
    await mail.bringToFront();
    await mail.locator('#spellit-inline .line').hover();
    await mail.locator('#spellit-inline ins').waitFor();
    await mail.keyboard.press('Meta+s');
    await mail.waitForFunction(() => document.getElementById('draft').innerText === 'Unsaved draft. She goes home.');
    await worker.evaluate(() => chrome.storage.local.set({ live: true }));
    await secondMail.bringToFront();
    await secondMail.locator('#draft').click();
    await secondMail.keyboard.press('End');
    await secondMail.keyboard.type(' They go.');
    await secondMail.locator('#spellit-inline .line').waitFor();
    assert.deepEqual(await worker.evaluate(() => self.inputs),
      ['Unsaved draft. She go home.', 'She go home.', 'Unsaved draft. They go.']);
    assert.equal(loads, loadsBefore);
    console.log('Repeated extension reloads updated Docs and Gmail without navigation, draft loss or duplicate checks.');
  } finally {
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
