async function currentEditor() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.startsWith('https://mail.google.com/mail/')) return { tab, app: 'Gmail' };
  if (/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\//.test(tab?.url)) return { tab, app: 'Google Docs' };
  throw new Error('Select text in a Google Doc or Gmail draft, or paste it here.');
}

async function selection(tabId, change, pageId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'selection', change, pageId });
  } catch {
    throw new Error('Refresh the tab to load Spellit, then select your text again.');
  }
}

export async function readSelection() {
  const { tab, app } = await currentEditor();
  const { result, pageId } = await selection(tab.id);
  if (!result?.trim()) {
    throw new Error('Select text in the document or draft first, or paste it here.');
  }
  return { tabId: tab.id, pageId, url: tab.url, app, original: result };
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
  if (result !== 'sent') {
    throw new Error(app + ' didn’t accept the edit. Copy the revised text and paste it manually.');
  }
}
