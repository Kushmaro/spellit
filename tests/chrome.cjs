// Uses the installed macOS helper with a disposable account. OpenAI and Docs are simulated.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const dir = path.resolve(__dirname, '../extension');
const original = 'She write very well. I thnk it is clear.';

async function run() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'spellit-'));
  const hosts = 'NativeMessagingHosts/com.kushmaro.spellit.json';
  fs.mkdirSync(path.join(profile, 'NativeMessagingHosts'));
  fs.copyFileSync(path.join(os.homedir(), 'Library/Application Support/Google/Chrome', hosts), path.join(profile, hosts));
  const launch = () => chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 360, height: 740 },
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  let browser = await launch();
  try {
    browser.setDefaultTimeout(5000);
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    const url = new URL('panel.html', worker.url()).href;
    const setup = await browser.newPage();
    // Simulate an existing 1.1.1 installation and a missing helper on first open.
    await worker.evaluate(() => chrome.storage.local.set({ apiKey: 'sk-test-legacy' }));
    await setup.addInitScript(() => {
      if (!sessionStorage.failedOnce) {
        sessionStorage.failedOnce = true;
        chrome.runtime.sendNativeMessage = async () => { throw Error('unavailable'); };
      }
    });
    await setup.goto(url);
    await setup.getByRole('heading', { name: 'Reconnect Spellit' }).waitFor();
    await setup.getByText(/previous key is still in Chrome storage/).first().waitFor();
    assert(await setup.isVisible('#key'));
    assert(await setup.isHidden('#compose'));
    assert(await setup.evaluate(async () => (await chrome.storage.local.get('apiKey')).apiKey === 'sk-test-legacy'));
    await setup.reload();
    await setup.getByText('Check writing', { exact: true }).waitFor();
    const account = await setup.evaluate(async () => (await chrome.storage.local.get('account')).account);
    assert.match(account, /^[0-9a-f-]{36}$/);
    assert(await setup.evaluate(async () => !(await chrome.storage.local.get('apiKey')).apiKey));
    await setup.click('#settings');
    await setup.getByRole('heading', { name: 'Settings' }).waitFor();
    assert(await setup.isHidden('#key'));
    await setup.click('#openai summary');
    await setup.fill('#key', 'sk-test-update');
    await setup.click('#save');
    await setup.getByText('Key saved in macOS Keychain.').waitFor();
    assert(await setup.evaluate(async () => !JSON.stringify(await chrome.storage.local.get()).includes('sk-test')));
    assert(await setup.evaluate(async () => !(await chrome.storage.sync.get('apiKey')).apiKey));
    await setup.uncheck('#live');
    await setup.getByText(/Automatic checks are off.*⌘S/).waitFor();
    await setup.click('#settings');
    await setup.click('#websites summary');
    await setup.uncheck('#gmail');
    await setup.click('#suggestionTypes summary');
    assert.equal(await setup.locator('#suggestionTypes [type=range]').count(), 2);
    await setup.locator('[name="Clarity"]').press('ArrowLeft');
    await setup.waitForFunction(async () => (await chrome.storage.local.get('strength')).strength.Clarity === 1);
    await setup.uncheck('[value="Clarity"]');
    assert(await setup.isDisabled('[name="Clarity"]'));
    // Drag the Tone thumb from the middle to the far right.
    const tone = await setup.locator('[name="Tone"]').boundingBox();
    const y = tone.y + tone.height / 2;
    await setup.mouse.move(tone.x + tone.width / 2, y);
    await setup.mouse.down();
    await setup.mouse.move(tone.x + tone.width - 2, y, { steps: 5 });
    assert.equal(await setup.textContent('[name="Tone"] + output'), 'Polish everything');
    assert.equal(await setup.evaluate(async () => (await chrome.storage.local.get('strength')).strength.Tone), 2);
    await setup.mouse.up();
    await setup.waitForFunction(async () => {
      const { strength } = await chrome.storage.local.get('strength');
      return strength.Tone === 3 && strength.Clarity === 1;
    });
    await setup.click('#writing summary');
    await setup.selectOption('#docsTarget', 'Technical');
    await setup.selectOption('#gmailTarget', 'Email');
    await setup.click('#dictionary summary');
    await setup.fill('#term', '  Spellit  ');
    await setup.press('#term', 'Enter');
    await setup.getByText('1 saved term').waitFor();
    await browser.close();
    browser = await launch();
    browser.setDefaultTimeout(5000);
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
      return route.abort();
    });
    const panel = await browser.newPage();
    await panel.addInitScript(({account, original}) => {
      window.calls = 0;
      const send = chrome.runtime.sendNativeMessage.bind(chrome.runtime);
      chrome.runtime.sendNativeMessage = (host, message) => {
        if (message.action !== 'proofread') return send(host, message);
        if (message.account !== account || message.body.input !== original || message.key) throw Error();
        window.proofreading = message.body;
        window.calls++;
        const edits = [
          { original: 'write', replacement: 'writes', category: 'Grammar', reason: 'Use a singular verb with “she”.' },
          { original: 'thnk', replacement: 'think', category: 'Spelling', reason: 'Add the missing “i” in “think”.' }
        ];
        const usage = { input_tokens: 1234, output_tokens: 178 };
        return Promise.resolve({ status: 200, data: { status: 'completed', usage, output: [
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }] }
        ] } });
      };
      navigator.clipboard.writeText = async value => { window.copied = value; };
    }, { account, original });
    const errors = [];
    panel.on('pageerror', e => errors.push(e.message));
    await panel.goto(url);
    async function screenshot(name) {
      if (process.env.SCREENSHOTS) await panel.screenshot({animations: 'disabled', path: path.join(process.env.SCREENSHOTS, name + '.png')});
    }
    await panel.getByText('Check writing', {exact:true}).waitFor();
    assert.deepEqual(await panel.locator('#usage dd').allTextContents(), ['0', '0', '$0.00']);
    assert.equal(await panel.isChecked('#live'), false);
    await panel.click('#settings');
    assert.equal(await panel.isChecked('#settingsLive'), false);
    assert.equal(await panel.textContent('#keyStatus'), 'Connected · GPT-6 Luna');
    assert.equal(await panel.textContent('#siteStatus'), 'Google Docs');
    assert.equal(await panel.textContent('#writingStatus'), 'Docs: Technical document · Gmail: Email or message');
    assert.equal(await panel.textContent('#typeStatus'), 'Spelling, Grammar, Punctuation, Tone');
    await screenshot('settings');
    await panel.check('#settingsLive');
    await panel.waitForFunction(() => document.querySelector('#live').checked);
    await panel.click('#websites summary');
    await panel.uncheck('#docs');
    await panel.waitForFunction(() => document.querySelector('#live').disabled);
    await panel.check('#docs');
    await panel.click('#suggestionTypes summary');
    assert.equal(await panel.inputValue('[name="Tone"]'), '3');
    assert.equal(await panel.inputValue('[name="Clarity"]'), '1');
    await screenshot('strength');
    await panel.click('#writing summary');
    await screenshot('writing');
    await panel.click('#dictionary summary');
    await panel.fill('#term', 'spellit');
    await panel.press('#term', 'Enter');
    await panel.getByText('Already in your dictionary.').waitFor();
    await panel.getByRole('button', { name: 'Remove Spellit' }).click();
    await panel.getByText('Add names and technical terms').waitFor();
    await panel.fill('#term', 'Reflex');
    await panel.press('#term', 'Enter');
    await panel.getByText('1 saved term').waitFor();
    await screenshot('dictionary');
    await panel.click('#openai summary');
    assert.equal(await panel.inputValue('#key'), '');
    await screenshot('connect');
    await panel.click('#close');
    assert(await panel.isChecked('#live'));
    await screenshot('start');
    const docs = await browser.newPage();
    await docs.goto('https://docs.google.com/document/d/test/edit');
    await panel.click('#import');
    await panel.waitForFunction(() => document.querySelector('#draft').value || !document.querySelector('#feedback').hidden);
    if (!await panel.inputValue('#draft')) throw new Error(await panel.textContent('#feedback'));
    assert.equal(await panel.inputValue('#draft'), original);
    assert.equal(await panel.evaluate(() => window.calls), 0);
    await panel.click('#check');
    await panel.waitForSelector('article');
    const body = await panel.evaluate(() => window.proofreading);
    assert.match(body.instructions, /technical/i);
    assert.match(body.instructions, /every sentence into line/i);
    assert.doesNotMatch(JSON.stringify(body), /Reflex/);
    assert.deepEqual(body.text.format.schema.properties.edits.items.properties.category.enum,
      ['Spelling', 'Grammar', 'Punctuation']);
    assert.deepEqual(body.text.format.schema.required, ['tone', 'edits']);
    await panel.getByText('1,234', { exact: true }).waitFor();
    assert.deepEqual(await panel.locator('#usage dd').allTextContents(), ['1,234', '178', '$0.000212']);
    assert.equal(await panel.evaluate(() => window.calls), 1);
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
    await panel.click('#openai summary');
    await panel.click('#forget');
    await panel.getByText('Key removed.').waitFor();
    await panel.click('#edit');
    await panel.getByRole('heading', { name: 'Welcome to Spellit' }).waitFor();
    assert.equal(await panel.evaluate(async id => (await chrome.runtime.sendNativeMessage(
      'com.kushmaro.spellit', { action: 'status', account: id })).connected, account), false);
    assert.deepEqual(errors, []);
    await browser.close();
    browser = await launch();
    const reopened = await browser.newPage();
    await reopened.goto(url);
    await reopened.getByRole('heading', { name: 'Welcome to Spellit' }).waitFor();
    assert(await reopened.isHidden('#compose'));
    if (process.env.SCREENSHOTS) await reopened.screenshot({ animations: 'disabled', path: path.join(process.env.SCREENSHOTS, 'onboarding.png') });
    await reopened.fill('#key', 'sk-test-onboarding');
    await reopened.click('#settings');
    assert(await reopened.isChecked('#settingsLive'));
    assert(await reopened.isHidden('#openai'));
    await reopened.click('#close');
    assert.equal(await reopened.inputValue('#key'), 'sk-test-onboarding');
    await reopened.click('#save');
    await reopened.getByText(/You’re all set/).waitFor();
    assert(await reopened.isVisible('#draft'));
    assert(await reopened.isHidden('#onboarding'));
    assert.equal(await reopened.inputValue('#key'), '');
    assert(await reopened.evaluate(async () => !JSON.stringify(await chrome.storage.local.get()).includes('sk-test')));
    assert.deepEqual(await reopened.locator('#usage dd').allTextContents(), ['2,468', '356', '$0.000425']);
    assert(await reopened.evaluate(async () => !(await chrome.storage.local.get('apiKey')).apiKey));
    await reopened.evaluate(() => { navigator.clipboard.writeText = async value => { window.copied = value; }; });
    await reopened.click('#settings');
    await reopened.click('#diagnostics summary');
    await reopened.getByText(/panel · unverified/).waitFor();
    await reopened.click('#copyLog');
    const log = await reopened.evaluate(() => window.copied);
    assert.match(log, /Selection matched · Paste sent/);
    assert.match(log, /Selection mismatch · No paste/);
    assert.doesNotMatch(log, /She write|another sentence|docs.google.com|sk-test/);
    await reopened.click('#clearLog');
    await reopened.getByText('No fixes recorded yet.').waitFor();
    assert.equal(await reopened.evaluate(async () => (await chrome.storage.local.get('diagnostics')).diagnostics), undefined);
    console.log('Chrome extension flow, restart persistence and key removal passed.');
  } finally {
    const active = browser.serviceWorkers()[0];
    if (active) await active.evaluate(async () => {
      const { account } = await chrome.storage.local.get('account');
      if (account) await chrome.runtime.sendNativeMessage('com.kushmaro.spellit', { action: 'forget', account });
    });
    await browser.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
