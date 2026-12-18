async function currentDoc() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\//.test(tab?.url)) {
    throw new Error('Open a Google Doc and select some text, or paste it here.');
  }
  return tab;
}

async function selection(tabId, change, pageId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'selection', change, pageId });
  } catch {
    throw new Error('Refresh the Google Docs tab to load Spellit, then select your text again.');
  }
}

export async function readSelection() {
  const tab = await currentDoc();
  const { result, pageId } = await selection(tab.id);
  if (!result?.trim()) {
    throw new Error('Select text in the document first. If Docs blocks access, copy the text and paste it here.');
  }
  return { tabId: tab.id, pageId, url: tab.url, original: result };
}

export async function replaceSelection(source, replacement) {
  const tab = await currentDoc();
  if (tab.id !== source.tabId || tab.url !== source.url) {
    throw new Error('Return to the original Google Doc and select the same passage.');
  }
  const { result } = await selection(tab.id, { original: source.original, replacement }, source.pageId);
  if (result === 'changed') {
    throw new Error('The selection changed. Select the original passage again or copy the revised text.');
  }
  if (result !== 'sent') {
    throw new Error('Docs didn’t accept the edit. Copy the revised text and paste it into your document.');
  }
}
