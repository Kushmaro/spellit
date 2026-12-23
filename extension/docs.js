import { siteOf, sites } from './sites.js';

async function currentEditor() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = siteOf(tab?.url);
  if (site && (site !== 'docs' || /^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\//.test(tab.url))) {
    return { tab, site, app: sites[site].name };
  }
  throw new Error('Select text on a website enabled in Settings, or paste it here.');
}

async function selection(tabId, change, pageId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'selection', change, pageId });
  } catch {
    throw new Error('Refresh the tab to load Spellit, then select your text again.');
  }
}

export async function readSelection() {
  const { tab, site, app } = await currentEditor();
  const { result, pageId } = await selection(tab.id);
  if (!result?.trim()) {
    throw new Error(site === 'notion' ? 'Select text within one Notion block first, or paste it here.'
      : 'Select text in the document or draft first, or paste it here.');
  }
  return { tabId: tab.id, pageId, url: tab.url, site, app, original: result };
}

export async function replaceSelection(source, replacement) {
  const { tab, app } = await currentEditor();
  if (tab.id !== source.tabId || app !== source.app || (app === 'Google Docs' && tab.url !== source.url)) {
    throw new Error('Return to the original document or draft and select the same passage.');
  }
  const { result } = await selection(tab.id, { original: source.original, replacement }, source.pageId);
  if (result === 'changed') {
    throw new Error('The selection changed. Select the original passage again or copy the revised text.');
  }
  if (result === 'locked') {
    throw new Error('The selection includes a mention or link that Spellit can’t rewrite. Make these edits by hand.');
  }
  if (result !== 'sent') {
    throw new Error(app + ' didn’t accept the edit. Copy the revised text and paste it manually.');
  }
}
