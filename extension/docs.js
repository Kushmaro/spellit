// Runs in Chrome's isolated world. Docs draws the document on a canvas and
// handles clipboard events in a separate frame. Never read the OS clipboard.
function accessSelection(change) {
  const editor = document.querySelector('.docs-texteventtarget-iframe')?.contentDocument;
  const target = editor?.querySelector('[contenteditable="true"]') || editor?.activeElement;
  if (!target) return null;

  const data = new DataTransfer();
  target.dispatchEvent(new ClipboardEvent('copy', {
    clipboardData: data, bubbles: true, cancelable: true
  }));
  const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
  if (!change) return text;
  if (!text || text !== change.original) return 'changed';

  const paste = new DataTransfer();
  paste.setData('text/plain', change.replacement);
  const event = new ClipboardEvent('paste', {
    clipboardData: paste, bubbles: true, cancelable: true
  });
  target.dispatchEvent(event);
  return event.defaultPrevented ? 'sent' : 'unsupported';
}

async function currentDoc() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\//.test(tab?.url)) {
    throw new Error('Open a Google Doc and select some text, or paste it here.');
  }
  return tab;
}

export async function readSelection() {
  const tab = await currentDoc();
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: accessSelection, args: [null]
  });
  if (!frame?.result?.trim()) {
    throw new Error('Select text in the document first. If Docs blocks access, copy the text and paste it here.');
  }
  return { tabId: tab.id, documentId: frame.documentId, url: tab.url, original: frame.result };
}

export async function replaceSelection(source, replacement) {
  const tab = await currentDoc();
  if (tab.id !== source.tabId || tab.url !== source.url) {
    throw new Error('Return to the original Google Doc and select the same passage.');
  }
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, documentIds: [source.documentId] },
    func: accessSelection, args: [{ original: source.original, replacement }]
  });
  if (frame?.result === 'changed') {
    throw new Error('The selection changed. Select the original passage again or copy the revised text.');
  }
  if (frame?.result !== 'sent') {
    throw new Error('Docs didn’t accept the edit. Copy the revised text and paste it into your document.');
  }
}
