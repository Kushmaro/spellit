import { checkWriting, inlineEdit } from './checker.js';
import { credential } from './keychain.js';
import { recordDocsFix } from './diagnostics.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const editors = ['https://docs.google.com/document/', 'https://mail.google.com/mail/'];

// Chrome treats Reload on an unpacked extension as an update. Reuse the
// manifest's file order and execution worlds without navigating the tab.
async function updateOpenTabs() {
  const scripts = chrome.runtime.getManifest().content_scripts;
  const tabs = await chrome.tabs.query({ url: editors.map(url => url + '*') });
  await Promise.all(tabs.map(async tab => {
    if (tab.discarded) return; // Normal content scripts run when Chrome restores it.
    const url = editors.find(prefix => tab.url?.startsWith(prefix));
    if (!url) return;
    try {
      for (const { matches, js, world } of scripts) {
        if (matches.includes(url + '*')) {
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: js, world: world || 'ISOLATED' });
        }
      }
    } catch {
      // One tab may have closed, navigated away or lost site access.
      console.warn('Spellit could not attach to an open editor tab.');
    }
  }));
}

// On update, migrate even when the panel is closed. If the helper is
// unavailable the panel will retry and explain how to finish migration.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await storageReady;
  if ((await chrome.storage.local.get('apiKey')).apiKey) {
    await credential('status').catch(() => {});
  }
  if (reason === 'update' || reason === 'install') await updateOpenTabs();
});

async function liveSettings() {
  await storageReady;
  const { account, live = true } = await chrome.storage.local.get(['account', 'live']);
  return { account, enabled: !!account, live };
}

chrome.storage.local.onChanged.addListener(async changes => {
  if (!changes.live && !changes.account) return;
  const { enabled, live } = await liveSettings();
  const tabs = await chrome.tabs.query({ url: editors.map(url => url + '*') });
  for (const tab of tabs) {
    // A tab may still be loading.
    chrome.tabs.sendMessage(tab.id, { type: 'live', enabled, live }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.frameId !== 0 || !editors.some(url => sender.url?.startsWith(url))) return;
  if (message.type === 'docsFix' && sender.url.startsWith(editors[0])) {
    storageReady.then(() => recordDocsFix(message)).then(() => reply(true), () => reply(false));
    return true;
  }
  if (message.type !== 'status' && message.type !== 'proofread') return;
  liveSettings().then(async ({ account, enabled, live }) => {
    if (!enabled || message.type === 'status' || (!live && !message.manual)) return reply({ enabled, live });
    const text = message.text;
    if (typeof text !== 'string' || text.length > 4000) return reply({ edits: [] });
    const { edits, skipped } = await checkWriting(text, account, new AbortController().signal, () => {});
    reply({ edits: edits.map(inlineEdit), skipped });
  }).catch(error => reply({ error: error.message }));
  return true;
});
