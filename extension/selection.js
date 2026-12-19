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
  // Docs can apply a paste without canceling the event. "sent" only
  // confirms dispatch after the exact selection check above.
  return 'sent';
}

// A diagnostic contains only fixed status codes and timing. Never forward
// the selection, replacement, URL or an exception message to the log.
function logDocsFix(trigger, started, paste, outcome) {
  if (!chrome.runtime?.id) return;
  chrome.runtime.sendMessage({
    type: 'docsFix', trigger, elapsedMs: Math.round(performance.now() - started), paste, outcome
  }).catch(() => {});
}

function registerSelection() {
  const pageId = crypto.randomUUID();
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.type !== 'selection') return;
    const started = performance.now();
    const stale = message.pageId && message.pageId !== pageId;
    const result = stale ? 'changed' : accessSelection(message.change);
    if (message.change) {
      logDocsFix('panel', started, stale ? undefined : result, stale ? 'stale' :
        result === 'sent' ? 'unverified' : 'blocked');
    }
    reply({ pageId, result });
  });
}
