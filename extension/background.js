import { checkWriting, inlineEdit, loadPreferences } from './checker.js';
import { credential } from './keychain.js';
import { recordDocsFix } from './diagnostics.js';
import { ids, optional, patterns, siteOf, sites } from './sites.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

const scriptsFor = id => ['overlay.js', 'editor.js', sites[id].script];

// Attach to tabs that were open before the scripts were available. Scripts
// that are already running in a tab ignore the second copy.
async function attach(id) {
  const scripts = sites[id].script ? [{ js: scriptsFor(id) }]
    : chrome.runtime.getManifest().content_scripts.filter(({ matches }) => matches.includes(patterns(id)[0]));
  const tabs = await chrome.tabs.query({ url: patterns(id) });
  await Promise.all(tabs.map(async tab => {
    if (tab.discarded) return; // Normal content scripts run when Chrome restores it.
    try {
      for (const { js, world } of scripts) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: js, world: world || 'ISOLATED' });
      }
    } catch {
      // One tab may have closed, navigated away or lost site access.
      console.warn('Spellit could not attach to an open editor tab.');
    }
  }));
}

const granted = id => chrome.permissions.contains({ origins: patterns(id) });

// Run optional sites only while they are on and Chrome still grants access.
// Chrome drops registered scripts when the extension updates.
function syncSites() {
  return navigator.locks.request('spellit-sites', async () => {
    const settings = await liveSettings();
    const registered = (await chrome.scripting.getRegisteredContentScripts()).map(script => script.id);
    for (const id of optional) {
      const on = settings[id] && await granted(id);
      if (on && !registered.includes(id)) {
        await chrome.scripting.registerContentScripts([{ id, matches: patterns(id), js: scriptsFor(id), runAt: 'document_end' }]);
        await attach(id);
      } else if (!on && registered.includes(id)) {
        await chrome.scripting.unregisterContentScripts({ ids: [id] });
      }
      if (settings[id] && !on) await chrome.storage.local.set({ [id]: false });
    }
  });
}
chrome.runtime.onStartup.addListener(syncSites);
// Without access, Chrome hides which tabs belong to a site. Tell every tab,
// and the site's own editors stop.
chrome.permissions.onRemoved.addListener(async () => {
  await syncSites();
  const revoked = [];
  for (const id of optional) if (!await granted(id)) revoked.push(sites[id].name);
  for (const tab of await chrome.tabs.query({})) {
    for (const app of revoked) chrome.tabs.sendMessage(tab.id, { type: 'revoked', app }).catch(() => {});
  }
});

// On update, migrate even when the panel is closed. If the helper is
// unavailable the panel will retry and explain how to finish migration.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await storageReady;
  if ((await chrome.storage.local.get('apiKey')).apiKey) {
    await credential('status').catch(() => {});
  }
  if (reason === 'update' || reason === 'install') {
    await Promise.all(ids.filter(id => !sites[id].script).map(attach));
    await syncSites();
  }
});

async function liveSettings() {
  await storageReady;
  const { account } = await chrome.storage.local.get('account');
  return { ...await loadPreferences(), account };
}

function editorSettings(url, settings) {
  return { enabled: !!settings.account && settings[siteOf(url)], live: settings.live };
}

chrome.storage.local.onChanged.addListener(async changes => {
  const all = changes.live || changes.account || changes.types || changes.dictionary || changes.targets || changes.strength;
  const changed = ids.filter(id => all || changes[id]);
  if (!changed.length) return;
  await syncSites();
  const settings = await liveSettings();
  for (const id of changed) {
    // Without access, Chrome hides the tab's address and can't match it.
    for (const tab of await chrome.tabs.query({ url: patterns(id) })) {
      // A tab may still be loading.
      chrome.tabs.sendMessage(tab.id, { type: 'live', ...editorSettings(tab.url, settings) }).catch(() => {});
    }
    // Hand back access after telling open tabs to stop.
    if (sites[id].script && !settings[id]) await chrome.permissions.remove({ origins: patterns(id) }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.frameId !== 0 || !siteOf(sender.url)) return;
  if (message.type === 'docsFix' && siteOf(sender.url) === 'docs') {
    storageReady.then(() => recordDocsFix(message)).then(() => reply(true), () => reply(false));
    return true;
  }
  if (message.type !== 'status' && message.type !== 'proofread') return;
  liveSettings().then(async settings => {
    const { enabled, live } = editorSettings(sender.url, settings);
    if (!enabled || message.type === 'status' || (!live && !message.manual)) return reply({ enabled, live });
    const text = message.text;
    if (typeof text !== 'string' || text.length > 4000) return reply({ edits: [] });
    const { edits, skipped } = await checkWriting(text, settings.account, new AbortController().signal, () => {},
      { ...settings, target: settings.targets[siteOf(sender.url)] });
    reply({ edits: edits.map(inlineEdit), skipped });
  }).catch(error => reply({ error: error.message }));
  return true;
});
