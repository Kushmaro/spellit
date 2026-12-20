import { checkWriting, LIMIT, preferences, revisedText } from './checker.js';
import { readSelection, replaceSelection } from './docs.js';
import { credential } from './keychain.js';
import { formatCost } from './usage.js';
import { clearDiagnostics } from './diagnostics.js';

await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

const $ = selector => document.querySelector(selector);
const draft = $('#draft');
const settings = $('dialog');
const prefs = await chrome.storage.local.get(preferences);
let source = null;
let review = null;
let request = null;
let connected = false;
let history = [];

function feedback(message = '', error = false) {
  $('#feedback').hidden = !message;
  $('#feedback').textContent = message;
  $('#feedback').classList.toggle('error', error);
}

function updateDraft() {
  const count = draft.value.match(/\S+/gu)?.length || 0;
  $('#words').textContent = count.toLocaleString() + (count === 1 ? ' word' : ' words');
  $('#origin').textContent = source?.app ?? '';
  $('#clear').hidden = !draft.value || !!request;
  $('#import').disabled = !!request;
  draft.readOnly = !!request;
  $('#cancel').hidden = !request;
  $('#check').disabled = !!request || (connected && (!count || draft.value.length > LIMIT));
  $('#check').setAttribute('aria-busy', String(!!request));
  $('#settings').disabled = !!request;
  $('#action').textContent = request ? 'Checking…' : connected ? 'Check writing' : 'Connect OpenAI';
  $('#privacy').textContent = connected
    ? 'Powered by OpenAI · GPT-6 Luna'
    : 'Use your own API key to check writing with GPT-6 Luna.';
  if (draft.value.length > LIMIT) feedback('Choose up to 40,000 characters for each check.', true);
}

function updateLive() {
  const { docs, gmail, live } = prefs;
  const sites = [docs && 'Google Docs', gmail && 'Gmail'].filter(Boolean).join(' and ');
  $('#siteStatus').textContent = sites || 'Inline checks off';
  $('#liveStatus').textContent = sites ? 'Automatic checks on enabled sites' : 'Enable a website below';
  $('#liveLabel').textContent = sites ? 'Check as I type in ' + sites.replace('Google Docs', 'Docs') : 'Check as I type';
  $('#live').disabled = $('#settingsLive').disabled = !sites;
  $('#live').checked = $('#settingsLive').checked = !!sites && live;
  $('#liveInfo').textContent = !connected ? 'Connect OpenAI to check your writing.'
    : !sites ? 'Enable a website in Settings to use inline checks and shortcuts.' : live
    ? 'Edited text goes to OpenAI after a pause. Hover over a purple underline to review a fix. Press ⌘S to check now.'
    : 'Automatic checks are off. Press ⌘S in ' + sites + ' to check a paragraph.';
}
$('#live').onchange = $('#settingsLive').onchange = event => chrome.storage.local.set({ live: event.target.checked });

const typeInputs = [...document.querySelectorAll('#suggestionTypes input')];
function showPreferences() {
  updateLive();
  for (const id of ['docs', 'gmail']) $('#' + id).checked = prefs[id];
  for (const input of typeInputs) {
    input.checked = prefs.types.includes(input.value);
    input.disabled = input.checked && prefs.types.length === 1;
  }
  $('#typeStatus').textContent = prefs.types.length === typeInputs.length ? 'All types' : prefs.types.join(', ');
  $('#style').value = prefs.style;
  $('#sensitivity').value = prefs.sensitivity;
  $('#writingStatus').textContent = $('#style').selectedOptions[0].text + ' · ' + prefs.sensitivity;
  $('#sensitivityInfo').textContent = {
    Essential: 'Flag only clear mistakes and skip optional edits.',
    Balanced: 'Catch mistakes and flag wording that gets in the way.',
    Thorough: 'Include subtle issues and useful refinements.'
  }[prefs.sensitivity];
}

function showDictionary() {
  const count = prefs.dictionary.length;
  $('#wordStatus').textContent = count ? count + (count === 1 ? ' saved term' : ' saved terms') : 'Add names and technical terms';
  $('#terms').replaceChildren(...prefs.dictionary.map(term => {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon push';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove ' + term);
    remove.onclick = () => {
      $('#termInfo').textContent = '';
      chrome.storage.local.set({ dictionary: prefs.dictionary.filter(word => word !== term) });
    };
    item.append(term, remove);
    return item;
  }));
}
$('#websites').onchange = ({ target }) => chrome.storage.local.set({ [target.id]: target.checked });
$('#writing').onchange = ({ target }) => chrome.storage.local.set({ [target.id]: target.value });
$('#suggestionTypes').onchange = () => {
  const types = typeInputs.filter(input => input.checked).map(input => input.value);
  if (!types.length) return showPreferences();
  chrome.storage.local.set({ types });
};
$('#addTerm').onsubmit = async event => {
  event.preventDefault();
  const term = $('#term').value.trim().normalize();
  if (!term) return $('#term').focus();
  if (prefs.dictionary.some(word => word.toLowerCase() === term.toLowerCase())) {
    $('#termInfo').textContent = 'Already in your dictionary.';
    return;
  }
  await chrome.storage.local.set({ dictionary: [...prefs.dictionary, term].sort((a, b) => a.localeCompare(b)) });
  $('#term').value = '';
  $('#termInfo').textContent = '';
  $('#term').focus();
};
$('#term').oninput = () => { $('#termInfo').textContent = ''; };

function setConnected(value) {
  connected = value;
  $('#keyStatus').textContent = value ? 'Connected · GPT-6 Luna' : 'Not connected';
  $('#forget').hidden = !value;
  $('#save').textContent = value ? 'Update key' : 'Save key';
  $('#keyInfo').textContent = value
    ? 'Saved in macOS Keychain. Enter a new key to replace it.'
    : 'Save your key in macOS Keychain. Spellit uses a local helper to contact OpenAI.';
  updateLive();
  updateDraft();
}

function openSettings(connect = false) {
  for (const section of settings.querySelectorAll('details')) section.open = false;
  $('#openai').open = connect || !$('#keyError').hidden;
  settings.showModal();
  settings.scrollTop = 0;
  if (connect) $('#key').focus();
}
$('#settings').onclick = () => openSettings();
settings.addEventListener('toggle', event => {
  const section = event.target;
  if (section.matches('details[open]')) section.scrollIntoView({ block: 'nearest' });
}, true);
$('#close').onclick = () => settings.close();
settings.onclose = () => {
  $('#key').value = $('#term').value = $('#termInfo').textContent = '';
};
async function updateKey(action) {
  $('#keyError').hidden = true;
  $('#save').disabled = $('#forget').disabled = true;
  try {
    const active = await credential(action, action === 'save' ? $('#key').value : undefined);
    setConnected(active);
    if (action !== 'status') {
      settings.close();
      feedback(active ? 'Key saved in macOS Keychain.' : 'Key removed.');
    }
  } catch (error) {
    const { apiKey, account } = await chrome.storage.local.get(['apiKey', 'account']);
    if (action === 'status') setConnected(false);
    const warning = apiKey ? 'Your previous key is still in Chrome storage. ' : '';
    $('#forget').hidden = !apiKey && !account;
    $('#keyError').textContent = warning + error.message;
    $('#keyError').hidden = false;
    if (!settings.open) feedback(warning + error.message, true);
  } finally {
    $('#save').disabled = $('#forget').disabled = false;
  }
}
$('#connect').onsubmit = event => {
  event.preventDefault();
  updateKey('save');
};
$('#forget').onclick = () => updateKey('forget');

function showDiagnostics(entries = []) {
  $('#logStatus').textContent = '';
  $('#copyLog').disabled = $('#clearLog').disabled = !entries.length;
  $('#fixLog').textContent = entries.slice().reverse().map(entry =>
    new Date(entry.at).toLocaleString() + ' · v' + entry.version + '\n' +
    entry.trigger + ' · ' + entry.outcome + ' · ' + entry.elapsedMs + ' ms\n' +
    'Selection ' + entry.selection + ' · ' + (entry.pasteSent ? 'Paste sent' : 'No paste')
  ).join('\n\n') || 'No fixes recorded yet.';
}
$('#diagnostics').ontoggle = async () => {
  if ($('#diagnostics').open) showDiagnostics((await chrome.storage.local.get('diagnostics')).diagnostics);
};
$('#copyLog').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('#fixLog').textContent);
    $('#logStatus').textContent = 'Log copied.';
  } catch {
    $('#logStatus').textContent = 'Select the log and copy it manually.';
  }
};
$('#clearLog').onclick = () => clearDiagnostics().catch(() => {
  $('#logStatus').textContent = 'Couldn’t clear the log.';
});

function showUsage({ input = 0, output = 0, nanoUSD = 0 } = {}) {
  $('#sent').textContent = input.toLocaleString('en-US');
  $('#received').textContent = output.toLocaleString('en-US');
  $('#cost').textContent = formatCost(nanoUSD);
}

chrome.storage.local.onChanged.addListener(changes => {
  if (changes.diagnostics && $('#diagnostics').open) showDiagnostics(changes.diagnostics.newValue);
  if (changes.usage) showUsage(changes.usage.newValue);
  if (changes.account) setConnected(!!changes.account.newValue);
  const keys = Object.keys(preferences).filter(key => changes[key]);
  if (keys.length) {
    for (const key of keys) prefs[key] = changes[key].newValue ?? preferences[key];
    showPreferences();
    if (changes.dictionary) showDictionary();
  }
});
const stored = await chrome.storage.local.get('usage');
showUsage(stored.usage);
showPreferences();
showDictionary();
await updateKey('status');

draft.oninput = () => {
  feedback();
  updateDraft();
};
$('#clear').onclick = () => {
  source = null;
  draft.value = '';
  draft.oninput();
  draft.focus();
};
$('#import').onclick = async () => {
  feedback();
  try {
    const next = await readSelection();
    if (draft.value && draft.value !== next.original && !confirm('Replace the text in Spellit with this selection?')) return;
    source = next;
    draft.value = source.original;
    updateDraft();
  } catch (error) {
    feedback(error.message, true);
  }
};

$('#check').onclick = async () => {
  if (!connected) return openSettings(true);
  request = new AbortController();
  feedback();
  updateDraft();
  try {
    const { account } = await chrome.storage.local.get('account');
    if (!account) return openSettings(true);
    review = await checkWriting(draft.value, account, request.signal, (part, total) => {
      if (total > 1) $('#action').textContent = 'Checking ' + part + ' of ' + total + '…';
    }, prefs);
    history = [];
    $('#compose').hidden = true;
    $('#review').hidden = false;
    render();
    window.scrollTo(0, 0);
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (error.name === 'TimeoutError') feedback('OpenAI took too long. Try a shorter passage.', true);
    else if (error instanceof TypeError || error instanceof SyntaxError) {
      feedback('No usable response from OpenAI. Check your connection and try again.', true);
    } else feedback(error.message, true);
  } finally {
    request = null;
    updateDraft();
  }
};
$('#cancel').onclick = () => request?.abort();

function decide(edits, decision) {
  history.push(edits);
  for (const edit of edits) edit.decision = decision;
  render();
}

function suggestion(edit) {
  const item = $('#suggestion').content.firstElementChild.cloneNode(true);
  item.className = edit.category;
  item.querySelector('.category').textContent = edit.category;
  item.querySelector('del').textContent = edit.original;
  item.querySelector('ins').textContent = edit.replacement;
  item.querySelector('p').textContent = edit.reason;
  item.querySelector('.accept').onclick = () => decide([edit], 'accepted');
  item.querySelector('.dismiss').onclick = () => decide([edit], 'dismissed');
  return item;
}

function render() {
  feedback();
  const { edits, skipped } = review;
  const pending = edits.filter(edit => !edit.decision);
  const preview = $('#preview');
  const list = $('#suggestions');
  const scroll = preview.scrollTop;
  preview.replaceChildren();
  list.replaceChildren();
  let cursor = 0;
  for (const edit of edits) {
    preview.append(draft.value.slice(cursor, edit.start));
    if (edit.decision === 'accepted') {
      const insert = document.createElement('ins');
      insert.textContent = edit.replacement;
      preview.append(insert);
    } else if (edit.decision === 'dismissed') {
      preview.append(edit.original);
    } else {
      const item = suggestion(edit);
      list.append(item);
      const mark = document.createElement('button');
      mark.className = edit.category;
      mark.textContent = edit.original;
      mark.title = edit.replacement;
      mark.onclick = () => {
        item.focus({ preventScroll: true });
        item.scrollIntoView({ block: 'center' });
      };
      preview.append(mark);
    }
    cursor = edit.end;
  }
  preview.append(draft.value.slice(cursor));
  preview.scrollTop = scroll;
  $('#summary').textContent = pending.length
    ? pending.length + (pending.length === 1 ? ' suggestion' : ' suggestions')
    : edits.length ? 'Review complete' : skipped ? 'No matching suggestions' : 'No issues found';
  $('#skipped').hidden = !skipped;
  $('#skipped').textContent = 'Skipped ' + skipped + ' unmatched or overlapping ' +
    (skipped === 1 ? 'edit.' : 'edits.') + ' Try a shorter selection.';
  $('#acceptAll').hidden = !pending.length;
  $('#acceptAll').onclick = () => decide(pending, 'accepted');
  $('#undo').disabled = !history.length;
  $('footer').hidden = false;
  $('#replace').hidden = $('#format').hidden = !source;
  $('#replace').disabled = !source || revisedText(draft.value, edits) === source.original;
  $('#copy').className = source ? 'secondary' : 'primary';
}

$('#undo').onclick = () => {
  for (const edit of history.pop()) delete edit.decision;
  render();
};
$('#edit').onclick = () => {
  draft.value = revisedText(draft.value, review.edits);
  review = null;
  history = [];
  $('#review').hidden = $('footer').hidden = true;
  $('#compose').hidden = false;
  $('#suggestions').replaceChildren();
  $('#preview').replaceChildren();
  $('#acceptAll').onclick = null;
  draft.oninput();
  draft.focus();
};
$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(revisedText(draft.value, review.edits));
    feedback('Copied with accepted changes.');
  } catch {
    feedback('Chrome blocked copying. Select the text in the preview and copy it manually.', true);
  }
};
$('#replace').onclick = async () => {
  $('#review').inert = true;
  $('#replace').disabled = true;
  try {
    const app = source.app;
    await replaceSelection(source, revisedText(draft.value, review.edits));
    source = null;
    render();
    feedback(app === 'Gmail' ? 'Edit sent to Gmail. Check your draft.' :
      'Edit sent to Docs. Check the document. If unchanged, copy and paste the revision.');
  } catch (error) {
    $('#replace').disabled = false;
    feedback(error.message, true);
  } finally {
    $('#review').inert = false;
  }
};
