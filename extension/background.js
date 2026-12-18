import { checkWriting } from './checker.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

async function liveSettings() {
  await storageReady;
  const { apiKey, live = true } = await chrome.storage.local.get(['apiKey', 'live']);
  return { apiKey, enabled: !!apiKey && live };
}

chrome.storage.local.onChanged.addListener(async () => {
  const { enabled } = await liveSettings();
  const tabs = await chrome.tabs.query({ url: 'https://docs.google.com/document/*' });
  for (const tab of tabs) {
    // Tabs opened before installation have no listener until refreshed.
    chrome.tabs.sendMessage(tab.id, { type: 'live', enabled }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.frameId !== 0 || !sender.url?.startsWith('https://docs.google.com/document/')) return;
  if (message.type !== 'status' && message.type !== 'proofread') return;
  liveSettings().then(async ({ apiKey, enabled }) => {
    if (!enabled || message.type === 'status') return reply({ enabled });
    const text = message.text;
    if (typeof text !== 'string' || text.length > 4000) return reply({ edits: [] });
    const { edits } = await checkWriting(text, apiKey, new AbortController().signal, () => {});
    reply({ edits });
  }).catch(error => reply({ error: error.message }));
  return true;
});
