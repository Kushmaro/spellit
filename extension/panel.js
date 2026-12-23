import { checkWriting, LIMIT, loadPreferences, preferences, revisedText, uncovered } from './checker.js';
import { readSelection, replaceSelection } from './docs.js';
import { credential } from './keychain.js';
import { formatCost } from './usage.js';
import { clearDiagnostics } from './diagnostics.js';
import { ids, optional, patterns, sites } from './sites.js';

await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

const $ = selector => document.querySelector(selector);
const draft = $('#draft');
const settings = $('dialog');
const prefs = await loadPreferences();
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
  $('#check').disabled = !!request || !count || draft.value.length > LIMIT;
  $('#check').setAttribute('aria-busy', String(!!request));
  $('#settings').disabled = !!request;
  $('#action').textContent = request ? 'Checking…' : 'Check writing';
  if (draft.value.length > LIMIT) feedback('Choose up to 40,000 characters for each check.', true);
}

const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
function updateLive() {
  const { live } = prefs;
  const on = ids.filter(id => prefs[id]);
  const names = list.format(on.map(id => sites[id].name));
  $('#siteStatus').textContent = names || 'Inline checks off';
  $('#liveStatus').textContent = names ? 'Automatic checks on enabled sites' : 'Enable a website below';
  $('#liveLabel').textContent = names ? 'Check as I type in ' + list.format(on.map(id => sites[id].short ?? sites[id].name)) : 'Check as I type';
  $('#live').disabled = $('#settingsLive').disabled = !names;
  $('#live').checked = $('#settingsLive').checked = !!names && live;
  $('#liveInfo').textContent = !names ? 'Enable a website in Settings to use inline checks and shortcuts.' : live
    ? 'Edited text goes to OpenAI after a pause. Hover over a purple underline to review a fix. Press ⌘S to check now.'
    : 'Automatic checks are off. Press ⌘S in ' + names + ' to check a paragraph.';
}
$('#live').onchange = $('#settingsLive').onchange = event => chrome.storage.local.set({ live: event.target.checked });

const typeInputs = [...document.querySelectorAll('#suggestionTypes [type=checkbox]')];
const strengthInputs = [...document.querySelectorAll('#suggestionTypes [type=range]')];
for (const id of ids) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  label.className = 'row live';
  Object.assign(input, { id, className: 'push', type: 'checkbox' });
  input.setAttribute('role', 'switch');
  label.append(sites[id].name, input);
  $('#siteList').append(label);
  const target = $('#target').content.firstElementChild.cloneNode(true);
  target.querySelector('label').textContent = 'In ' + sites[id].name;
  target.querySelector('label').htmlFor = target.querySelector('select').id = id + 'Target';
  target.querySelector('select').name = id;
  $('#targetList').append(target);
}
const targetInputs = [...document.querySelectorAll('#writing select')];
function showStrength(input) {
  const label = {
    Clarity: ['Only confusing', 'Wordy too', 'Polish everything'],
    Tone: ['Only hostile', 'Clear mismatches', 'Polish everything']
  }[input.name][input.value - 1];
  input.nextElementSibling.textContent = label;
  input.setAttribute('aria-valuetext', label);
}
function showPreferences() {
  updateLive();
  for (const id of ids) $('#' + id).checked = prefs[id];
  for (const input of typeInputs) {
    input.checked = prefs.types.includes(input.value);
    input.disabled = input.checked && prefs.types.length === 1;
  }
  for (const input of strengthInputs) {
    input.value = prefs.strength[input.name];
    input.disabled = !prefs.types.includes(input.name);
    showStrength(input);
  }
  $('#typeStatus').textContent = prefs.types.length === typeInputs.length ? 'All types' : prefs.types.join(', ');
  const shown = targetInputs.filter(input => {
    input.value = prefs.targets[input.name];
    return !(input.closest('div:has(> label)').hidden = optional.includes(input.name) && !prefs[input.name]);
  }).map(input => [sites[input.name].short ?? sites[input.name].name, input.selectedOptions[0].text]);
  $('#writingStatus').textContent = new Set(shown.map(([, target]) => target)).size === 1 ? shown[0][1]
    : shown.length > 2 ? 'Set for each website' : shown.map(pair => pair.join(': ')).join(' · ');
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
$('#websites').onchange = async ({ target }) => {
  const { id, checked } = target;
  $('#siteInfo').textContent = '';
  // Chrome only shows its access prompt in direct response to the click.
  if (checked && optional.includes(id) && !await chrome.permissions.request({ origins: patterns(id) }).catch(() => false)) {
    target.checked = false;
    $('#siteInfo').textContent = 'Chrome didn’t allow access to ' + sites[id].name + ', so it stays off.';
    return;
  }
  chrome.storage.local.set({ [id]: checked });
};
$('#writing').onchange = ({ target }) => chrome.storage.local.set({ targets: { ...prefs.targets, [target.name]: target.value } });
// Saving clears inline results in open tabs, so wait until the drag ends.
$('#suggestionTypes').oninput = ({ target }) => {
  if (target.type === 'range') showStrength(target);
};
$('#suggestionTypes').onchange = ({ target }) => {
  if (target.type === 'range') {
    return chrome.storage.local.set({ strength: { ...prefs.strength, [target.name]: Number(target.value) } });
  }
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

// Until a key is saved, onboarding replaces the main screen and borrows the
// key form from Settings.
function showView() {
  $('#review').hidden = $('footer').hidden = !review;
  $('#onboarding').hidden = connected || !!review;
  $('#compose').hidden = !connected || !!review;
  $('#usage').hidden = !$('#onboarding').hidden;
}

function showWelcome(saved) {
  $('#welcome').textContent = saved ? 'Reconnect Spellit' : 'Welcome to Spellit';
  $('#intro').textContent = saved
    ? 'Spellit couldn’t reach your saved key. Fix the problem below and reopen the panel, or enter the key again.'
    : 'Spellit checks your writing with your own OpenAI API key. Add it to get started.';
}

function setConnected(value) {
  connected = value;
  $(value ? '#openai' : '#onboarding').append($('#connect'));
  $('#openai').hidden = !value;
  showView();
  $('#keyStatus').textContent = value ? 'Connected · GPT-6 Luna' : 'Not connected';
  $('#forget').hidden = !value;
  $('#save').textContent = value ? 'Update key' : 'Save key';
  $('#keyInfo').textContent = value
    ? 'Saved in macOS Keychain. Enter a new key to replace it.'
    : 'Save your key in macOS Keychain. Spellit uses a local helper to contact OpenAI.';
  updateLive();
  updateDraft();
}

function openSettings() {
  for (const section of settings.querySelectorAll('details')) section.open = false;
  settings.showModal();
  settings.scrollTop = 0;
}
$('#settings').onclick = openSettings;
settings.addEventListener('toggle', event => {
  const section = event.target;
  if (section.matches('details[open]')) section.scrollIntoView({ block: 'nearest' });
}, true);
$('#close').onclick = () => settings.close();
settings.onclose = () => {
  if (connected) $('#key').value = '';
  $('#term').value = $('#termInfo').textContent = $('#siteInfo').textContent = '';
};
async function updateKey(action) {
  const onboarding = !connected;
  $('#keyError').hidden = true;
  $('#save').disabled = $('#forget').disabled = true;
  try {
    const active = await credential(action, action === 'save' ? $('#key').value : undefined);
    setConnected(active);
    if (action !== 'status') {
      showWelcome(false);
      $('#key').value = '';
      settings.close();
      feedback(!active ? 'Key removed.' : onboarding
        ? 'You’re all set. Start typing in Google Docs or Gmail, or check a passage here.' : 'Key saved in macOS Keychain.');
    }
  } catch (error) {
    const { apiKey, account } = await chrome.storage.local.get(['apiKey', 'account']);
    if (action === 'status') {
      setConnected(false);
      showWelcome(!!(apiKey || account));
    }
    const warning = apiKey ? 'Your previous key is still in Chrome storage. ' : '';
    $('#forget').hidden = !apiKey && !account;
    $('#keyError').textContent = warning + error.message;
    $('#keyError').hidden = false;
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
const stored = await chrome.storage.local.get(['usage', 'account']);
showUsage(stored.usage);
showPreferences();
showDictionary();
// Keychain can take a moment or prompt. Start from the saved account.
setConnected(!!stored.account);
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
  request = new AbortController();
  feedback();
  updateDraft();
  try {
    const { account } = await chrome.storage.local.get('account');
    review = await checkWriting(draft.value, account, request.signal, (part, total) => {
      if (total > 1) $('#action').textContent = 'Checking ' + part + ' of ' + total + '…';
    }, { ...prefs, target: prefs.targets[source?.site ?? 'docs'] });
    history = [];
    showView();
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
  const { skipped } = review;
  const edits = uncovered(review.edits);
  const pending = edits.filter(edit => !edit.decision);
  const preview = $('#preview');
  const list = $('#suggestions');
  const scroll = preview.scrollTop;
  preview.replaceChildren();
  list.replaceChildren();
  let cursor = 0;
  for (const edit of edits) {
    // Leave dismissed text in place, since a covered fix may follow inside it.
    if (edit.decision === 'dismissed') continue;
    preview.append(draft.value.slice(cursor, edit.start));
    if (edit.decision === 'accepted') {
      const insert = document.createElement('ins');
      insert.textContent = edit.replacement;
      preview.append(insert);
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
  showView();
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
    const { site, app } = source;
    await replaceSelection(source, revisedText(draft.value, review.edits));
    source = null;
    render();
    feedback(site !== 'docs' ? 'Edit sent to ' + app + '. Check your draft.' :
      'Edit sent to Docs. Check the document. If unchanged, copy and paste the revision.');
  } catch (error) {
    $('#replace').disabled = false;
    feedback(error.message, true);
  } finally {
    $('#review').inert = false;
  }
};
