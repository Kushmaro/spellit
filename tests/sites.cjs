const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Simulated LinkedIn, GitHub and Notion editors. No accounts or network.
const style = '<!doctype html><style>body{font:16px/1.6 Arial} .box{width:420px;padding:12px;margin:12px;border:1px solid grey}</style>';
const fixtures = {
  'www.linkedin.com': style + `<input id="search">
    <div id="post" class="box ql-editor" contenteditable="true" role="textbox"><p><a href="/in/sam-go" contenteditable="false">Sam go</a> start</p><p id="plain">Sam go</p></div>
    <div id="host"></div><script>
      document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML =
        '<div id="message" style="width:400px" contenteditable="true" role="textbox"><p><br></p></div>';
    </script>`,
  'github.com': style + `<textarea id="secret" name="secret_value"></textarea>
    <textarea id="comment" name="comment[body]" class="box js-comment-field" style="height:150px;font:14px/1.5 monospace"></textarea>`,
  // Notion wraps the page and its blocks in one editable area and redraws text itself.
  'www.notion.so': style + `<div id="root" contenteditable="true"><div class="notion-page-content box">
      <div data-content-editable-leaf="true" contenteditable="true" id="one">First block</div>
      <div data-content-editable-leaf="true" contenteditable="true" id="two">Second</div>
      <div class="notion-code-block"><div data-content-editable-leaf="true" contenteditable="true" id="code">run</div></div>
      <div data-content-editable-leaf="true" contenteditable="true" id="math">Here <span class="notion-text-equation-token" contenteditable="false">x+y</span> <b id="after">we</b></div>
      <div data-content-editable-leaf="true" contenteditable="true" id="other">Someone else</div>
      <div data-block-id="s1"><div data-content-editable-leaf="true" contenteditable="true" id="swap">Swapped</div></div>
    </div></div>`
};

async function run() {
  // Chrome's access prompt can't be answered in a test, so this copy already has access.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spellit-sites-'));
  fs.cpSync(path.resolve(__dirname, '../extension'), dir, { recursive: true });
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file));
  manifest.host_permissions.push(...manifest.optional_host_permissions);
  delete manifest.optional_host_permissions;
  fs.writeFileSync(file, JSON.stringify(manifest));
  const b = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    b.setDefaultTimeout(5000);
    const sw = b.serviceWorkers()[0] || await b.waitForEvent('serviceworker');
    await sw.evaluate(async () => {
      self.inputs = [];
      chrome.runtime.sendNativeMessage = async (host, { body }) => {
        self.inputs.push(body.input);
        self.instructions = body.instructions;
        const edits = [{ original: 'go', replacement: 'goes', category: 'Grammar', reason: 'Use the singular verb.' },
          { original: 'hom', replacement: 'home', category: 'Spelling', reason: 'Add the final e.' }]
          .filter(e => body.input.split(/\s/).includes(e.original));
        return { status: 200, data: { status: 'completed', usage: { input_tokens: 1, output_tokens: 1 },
          output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ edits }) }] }] } };
      };
      await chrome.storage.local.set({ account: 'test-account' });
    });
    const take = () => sw.evaluate(() => self.inputs.splice(0));
    await b.route('https://**/*', route => route.fulfill({ contentType: 'text/html', body: fixtures[new URL(route.request().url()).hostname] }));
    const errors = [];
    const open = async host => {
      const page = await b.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('https://' + host + '/');
      return page;
    };
    const linkedin = await open('www.linkedin.com');
    const github = await open('github.com');
    const notion = await open('www.notion.so');
    const overlay = '#spellit-inline';

    // Everything starts off, and refusing access keeps a site off.
    for (const page of [linkedin, github, notion]) assert.equal(await page.locator(overlay).count(), 0);
    const panel = await b.newPage();
    await panel.addInitScript(() => { chrome.runtime.sendNativeMessage = async () => ({ connected: true }); });
    await panel.goto(new URL('panel.html', sw.url()).href);
    await panel.evaluate(() => {
      window.request = chrome.permissions.request;
      chrome.permissions.request = async () => false;
    });
    assert.equal(await panel.locator('#linkedinTarget').evaluate(node => node.closest('div:has(> label)').hidden), true);
    await panel.locator('#settings').click();
    await panel.locator('#websites summary').click();
    await panel.locator('#linkedin').click();
    await panel.waitForFunction(() => document.getElementById('siteInfo').textContent.includes('LinkedIn'));
    assert.equal(await panel.locator('#linkedin').isChecked(), false);
    assert.equal((await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).length, 0);

    // Allowing access attaches to tabs that are already open.
    await panel.evaluate(() => { chrome.permissions.request = window.request; });
    for (const id of ['linkedin', 'github', 'notion']) await panel.locator('#' + id).click();
    for (const page of [linkedin, github, notion]) await page.waitForSelector(overlay, { state: 'attached' });
    assert.equal(await panel.locator('#linkedinTarget').inputValue(), 'Social');
    assert.equal(await panel.locator('#githubTarget').inputValue(), 'Technical');

    // LinkedIn: never touch a mention, and reach editors inside shadow roots.
    await linkedin.bringToFront();
    await linkedin.fill('#search', 'Private search');
    const cursor = (page, selector) => page.evaluate(selector => {
      const node = document.querySelector(selector);
      node.closest('[role=textbox]').focus();
      getSelection().selectAllChildren(node);
      getSelection().collapseToEnd();
    }, selector);
    await cursor(linkedin, '#post p');
    await linkedin.keyboard.type(' hom');
    const marks = page => page.locator(overlay + ' .line');
    await marks(linkedin).first().waitFor();
    assert.deepEqual(await take(), ['Sam go start hom']);
    assert.match(await sw.evaluate(() => self.instructions), /social media post/);
    assert.deepEqual(await marks(linkedin).evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))), ['Spelling · hom']);
    // The same words without a mention can be fixed, but not where they are one.
    await cursor(linkedin, '#plain');
    await linkedin.keyboard.type(' start hom');
    await marks(linkedin).nth(2).waitFor();
    assert.deepEqual(await marks(linkedin).evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))),
      ['Spelling · hom', 'Grammar · go', 'Spelling · hom']);
    await take();
    // Replacing a selection from the panel must not flatten a mention.
    const swap = async selector => {
      await linkedin.evaluate(selector => getSelection().selectAllChildren(document.querySelector(selector)), selector);
      return sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
        const { pageId, result: original } = await chrome.tabs.sendMessage(tab.id, { type: 'selection' });
        return (await chrome.tabs.sendMessage(tab.id, { type: 'selection', pageId, change: { original, replacement: 'Sam starts' } })).result;
      });
    };
    assert.equal(await swap('#post p'), 'locked');
    assert.equal(await linkedin.locator('#post a').count(), 1);
    assert.equal(await swap('#plain'), 'sent');
    await linkedin.locator('#message').click();
    await linkedin.keyboard.type('We go');
    await marks(linkedin).first().waitFor();
    assert.deepEqual(await take(), ['We go']);
    await marks(linkedin).first().hover();
    await linkedin.locator(overlay + ' ins').waitFor();
    await linkedin.keyboard.press('Meta+s');
    await linkedin.waitForFunction(() => document.getElementById('host').shadowRoot.getElementById('message').innerText.trim() === 'We goes');

    // GitHub: prose lines only, never other fields, with marks over the right word.
    await github.bringToFront();
    await github.click('#secret');
    await github.keyboard.type('Private go');
    await github.waitForTimeout(1400);
    assert.deepEqual(await take(), []);
    await github.click('#comment');
    await github.evaluate(() => { window.before = '```\nlet go = 1\n```\n> They go\n<!-- go -->\n'; });
    await github.evaluate(() => { document.getElementById('comment').value = window.before; });
    await github.keyboard.press('Meta+ArrowDown');
    await github.keyboard.type('She go hom');
    await marks(github).nth(1).waitFor();
    assert.deepEqual(await take(), ['She go hom']);
    const box = await github.locator('#comment').boundingBox();
    const mark = await marks(github).first().boundingBox();
    // 'go' starts after four monospace characters on the sixth line.
    const width = await github.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d');
      c.font = '14px monospace';
      return c.measureText('m').width;
    });
    assert(Math.abs(mark.x - (box.x + 13 + 4 * width)) < 2, 'mark x');
    assert(Math.abs(mark.y + mark.height - (box.y + 13 + 6 * 21)) < 8, 'mark y');
    await marks(github).first().hover();
    await github.locator(overlay + ' ins').waitFor();
    await github.keyboard.press('Meta+s');
    await github.waitForFunction(() => document.getElementById('comment').value.endsWith('\nShe goes hom'));
    assert((await github.inputValue('#comment')).startsWith('```\nlet go = 1\n```\n> They go\n<!-- go -->\n'));
    await github.keyboard.press('Meta+z');
    await github.waitForFunction(() => document.getElementById('comment').value.endsWith('\nShe go hom'));
    await take();

    // Only prose is ever eligible: change every line at once and see what is sent.
    const eligible = async lines => {
      await github.evaluate(() => { document.getElementById('comment').value = ''; });
      await github.click('#comment');
      await github.keyboard.insertText(lines.join('\n'));
      await github.waitForTimeout(1700);
      return take();
    };
    for (const [lines, sent] of [
      [['- ~~~js', '  list code', '  ~~~', 'After list'], ['After list']],
      [['Name | Value', '--- | ---', 'cell | cell', 'bare cell', '', 'After table'], ['After table']],
      [['    hosts:', '      - private.example.org', '', '- > nested quote', '1. top'], ['1. top']],
      [['````', '```', 'still code', '````', 'Use ```code``` here'], ['Use ```code``` here']],
      [['```', '    ```', 'still code', '```', 'After code'], ['After code']],
      [['- ```', '  code', 'Left the list'], ['Left the list']],
      [['-     code in item', '- ', '  text in item'], ['  text in item']],
      [['1. Run this', '', '    ```sh', '    code', '    ```', 'Then stop'], ['1. Run this', 'Then stop']],
      [['-\titem', '', '\t\tsecret'], ['-\titem']],
      [['- item', 'wrapped', '', '    ~~~', '  secret', '    ~~~'], ['- item', 'wrapped']],
      [['* * *', '', '    secret', 'After rule'], ['After rule']],
      [['Notes', '    <!--', 'Private', '-->'], ['Notes']],
      [['<!--', 'Private', '-->', 'Public'], ['Public']],
      [['Intro', '<pre>', 'secret', '</pre>'], ['Intro']]
    ]) assert.deepEqual(await eligible(lines), sent, lines.join('\n'));
    // Closing a fence reveals prose the writer didn't edit.
    assert.deepEqual(await eligible(['```', 'code', '', 'Untouched prose', 'More prose']), []);
    await github.evaluate(() => document.getElementById('comment').setSelectionRange(9, 9));
    await github.keyboard.insertText('```');
    await github.waitForTimeout(1400);
    assert.deepEqual(await take(), []);

    // An edit counts even when a code block already has the same words.
    await eligible(['~~~', 'She go', '~~~', 'She g']);
    await github.keyboard.type('o');
    await github.waitForTimeout(1400);
    assert.deepEqual(await take(), ['She go']);

    // Notion: check only the edited block, keep marks between blocks, skip code.
    await notion.bringToFront();
    const put = (id, text) => notion.evaluate(([id, text]) => {
      const node = document.getElementById(id).firstChild;
      getSelection().collapse(node, node.length);
      document.getElementById('root').focus();
      getSelection().collapse(node, node.length);
      return text;
    }, [id, text]).then(() => notion.keyboard.type(text));
    // Notion cancels the browser's edit and draws the text itself.
    await notion.evaluate(() => document.getElementById('root').addEventListener('beforeinput', event => {
      if (event.inputType !== 'insertText' || window.native) return;
      event.preventDefault();
      const { anchorNode: node, anchorOffset: at } = getSelection();
      node.insertData(at, event.data);
      // A collaborator changes another block at the same moment.
      document.getElementById('other').firstChild.data += '!';
      getSelection().collapse(node, at + event.data.length);
    }));
    await put('code', ' go');
    await notion.waitForTimeout(1400);
    assert.deepEqual(await take(), []);
    await put('two', ' go hom');
    await marks(notion).nth(1).waitFor();
    assert.deepEqual(await take(), ['Second go hom']);
    await put('one', ' hom');
    await marks(notion).nth(2).waitFor();
    assert.deepEqual(await take(), ['First block hom']);
    await put('after', ' go');
    await marks(notion).nth(3).waitFor();
    assert.deepEqual(await take(), ['Here [equation] we go']);
    // Notion can also swap in a new element for the block.
    await notion.evaluate(() => { window.native = true; });
    await notion.evaluate(() => document.getElementById('root').addEventListener('beforeinput', event => {
      const old = getSelection().anchorNode.parentElement;
      if (old.id !== 'swap') return;
      event.preventDefault();
      const fresh = old.cloneNode(true);
      fresh.firstChild.data += event.data;
      old.replaceWith(fresh);
      // The cursor moves on to a block a collaborator is changing.
      const other = document.getElementById('other').firstChild;
      other.data += '?';
      getSelection().collapse(event.data === 'w' ? other : fresh.firstChild, fresh.firstChild.length);
    }));
    await put('swap', ' now');
    await notion.waitForTimeout(1500);
    assert.deepEqual(await take(), ['Swapped now']);
    // A selection across blocks can't be replaced, so don't import it.
    for (const whole of [false, true]) {
      await notion.evaluate(whole => {
        const [one, two] = ['one', 'two'].map(id => document.getElementById(id));
        if (whole) getSelection().setBaseAndExtent(one.parentElement, 0, one.parentElement, 4);
        else getSelection().setBaseAndExtent(one.firstChild, 0, two.firstChild, 3);
      }, whole);
      assert.equal(await notion.evaluate(() => getSelection().isCollapsed), false);
      assert.equal(await sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'https://www.notion.so/*' });
        return (await chrome.tabs.sendMessage(tab.id, { type: 'selection' })).result;
      }), null);
    }

    // Losing access outside Spellit stops the site's open editors.
    await sw.evaluate(async () => {
      for (const tab of await chrome.tabs.query({})) chrome.tabs.sendMessage(tab.id, { type: 'revoked', app: 'GitHub' }).catch(() => {});
    });
    await github.bringToFront();
    assert.deepEqual(await eligible(['They go']), []);
    assert(await marks(notion).count());
    await notion.bringToFront();

    // Turning a site off stops it in open tabs and new ones.
    await panel.locator('#notion').click();
    await marks(notion).first().waitFor({ state: 'detached' });
    await put('two', ' go');
    await notion.waitForTimeout(1400);
    assert.deepEqual(await take(), []);
    assert.deepEqual((await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).map(s => s.id).sort(), ['github', 'linkedin']);
    assert.deepEqual(errors, []);
    console.log('LinkedIn, GitHub and Notion ok');
  } finally {
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exit(1); });
