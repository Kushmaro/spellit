(() => {
  // Gmail creates compose windows and inline replies after page load. Match
  // the editor itself, independent of the user's language or mailbox route.
  const bodySelector = 'div[contenteditable="true"][role="textbox"].Am.Al.editable';
  const excluded = [
    '.gmail_quote', '.gmail_quote_container', '.gmail_attr', '.gmail_extra', 'blockquote',
    '.gmail_signature', '[data-smartmail="gmail_signature"]', '.ajR', '.ajT',
    '[contenteditable="false"]', '[aria-hidden="true"]', '[hidden]', 'script', 'style'
  ].join(',');
  const { marks, close, notice, underline } = createSpellitOverlay(apply, redraw);
  let drafts = new WeakMap();
  let active;
  let enabled = false;
  let applying = false;
  let frame;

  function draftFor(editor) {
    if (!drafts.has(editor)) drafts.set(editor, { id: crypto.randomUUID(), results: new Map(), version: 0 });
    return drafts.get(editor);
  }

  function remember(results, text, edits) {
    results.set(text, edits);
    if (results.size > 40) results.delete(results.keys().next().value);
  }

  // Group inline formatting into paragraphs, keeping text-node offsets so
  // decorations never need to be inserted into the outgoing message.
  function paragraphs(editor) {
    const items = [];
    let item;
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.length) return;
        if (!item) {
          item = { editor, index: items.length, text: '', runs: [] };
          items.push(item);
        }
        item.runs.push({ node, start: item.text.length });
        item.text += node.data.replaceAll('\u00a0', ' ');
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches(excluded) || node.tagName === 'BR' || !node.getClientRects().length) {
        item = null;
        return;
      }
      const block = node.matches('div,p,li,pre,td,th,h1,h2,h3,h4,h5,h6,section');
      if (block) item = null;
      node.childNodes.forEach(visit);
      if (block) item = null;
    }
    editor.childNodes.forEach(visit);
    return items;
  }

  function rangeFor(item, edit) {
    const first = item.runs.findLast(run => run.start <= edit.start);
    const last = item.runs.findLast(run => run.start < edit.end);
    const range = document.createRange();
    range.setStart(first.node, edit.start - first.start);
    range.setEnd(last.node, edit.end - last.start);
    return range;
  }

  function redraw() {
    if (frame || !active || !enabled) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      marks.replaceChildren();
      if (!enabled || !active) return;
      if (!active.isConnected || !active.getClientRects().length) return activate(null);
      const { results } = draftFor(active);
      if (!results.size) return;
      for (const item of paragraphs(active)) {
        for (const edit of results.get(item.text) || []) {
          if (edit.dismissed) continue;
          for (const box of rangeFor(item, edit).getClientRects()) {
            // Skip lines hidden behind another window or a scroll boundary.
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            if (box.width && active.contains(hit)) underline(item, edit, box.left, box.right, box.bottom);
          }
        }
      }
    });
  }

  const mutations = new MutationObserver(redraw);
  const resize = new ResizeObserver(redraw);
  function activate(editor) {
    if (active === editor) return;
    close();
    marks.replaceChildren();
    mutations.disconnect();
    resize.disconnect();
    active = editor;
    if (editor) {
      mutations.observe(editor, { subtree: true, childList: true, characterData: true });
      resize.observe(editor);
      redraw();
    }
  }

  // Chrome's editing command keeps the change in Gmail's undo stack and
  // emits the input event used for autosave. Only replace the checked range.
  function replace(editor, range, replacement) {
    if (!editor.isConnected || !editor.isContentEditable) return false;
    editor.focus({ preventScroll: true });
    if (document.activeElement !== editor || !editor.contains(range.commonAncestorContainer)) return false;
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    applying = true;
    try {
      return document.execCommand('insertText', false, replacement);
    } finally {
      applying = false;
    }
  }

  function apply(item, edit) {
    close();
    if (!enabled || active !== item.editor || !active.isConnected) return;
    const fresh = paragraphs(active)[item.index];
    if (fresh?.text !== item.text) return notice('The draft changed. Review the updated text first.');
    const range = rangeFor(fresh, edit);
    if (range.toString().replaceAll('\u00a0', ' ') !== edit.original || !replace(active, range, edit.replacement)) {
      return notice('Gmail couldn’t apply the suggestion. Edit the text manually.');
    }
    const { results } = draftFor(item.editor);
    const revised = item.text.slice(0, edit.start) + edit.replacement + item.text.slice(edit.end);
    const shift = edit.replacement.length - edit.original.length;
    const remaining = (results.get(item.text) || []).filter(other => other !== edit);
    remember(results, revised, remaining.map(other => other.start < edit.end ? other :
      { ...other, start: other.start + shift, end: other.end + shift }));
    redraw();
  }

  async function check(editor, draft, token) {
    const pending = draft.pending;
    draft.pending = null;
    if (!enabled || drafts.get(editor) !== draft || !editor.isConnected || !editor.getClientRects().length) return;
    const changed = paragraphs(editor).filter(({ text }) => pending.has(text) && !draft.results.has(text));
    for (const { text, index } of changed.slice(0, 3)) {
      if (draft.version !== token || !editor.isConnected || paragraphs(editor)[index]?.text !== text) return;
      if (text.length > 4000) return notice('This paragraph is too long for live checking. Use the side panel.');
      const reply = await chrome.runtime.sendMessage({ type: 'proofread', text }).catch(() => null);
      if (draft.version !== token || drafts.get(editor) !== draft || !editor.isConnected || !enabled) return;
      if (!reply || reply.error) return notice(reply?.error || 'Refresh Gmail to reconnect Spellit.');
      if (!reply.edits) return;
      remember(draft.results, text, reply.edits);
      if (editor === active) redraw();
    }
  }

  document.addEventListener('focusin', event => {
    if (enabled && event.target.id !== 'spellit-inline') activate(event.target.closest(bodySelector));
  }, true);
  document.addEventListener('focusout', event => {
    if (event.target === active) activate(null);
  }, true);

  function typing(event) {
    const editor = event.target;
    if (!enabled || applying || !event.isTrusted || !editor.matches(bodySelector)) return;
    activate(editor);
    const draft = draftFor(editor);
    close();
    if (event.type === 'beforeinput') {
      draft.before = new Set(paragraphs(editor).map(item => item.text));
      return;
    }
    // Capture changes during the edit itself. Gmail can insert unrelated
    // content between keystrokes or while waiting for the typing pause.
    if (event.type === 'input' && draft.before) {
      draft.pending = new Set(paragraphs(editor).map(item => item.text).filter(text =>
        text.trim() && (!draft.before.has(text) || draft.pending?.has(text))));
      draft.before = null;
    }
    clearTimeout(draft.timer);
    const token = ++draft.version;
    if (!event.isComposing && draft.pending?.size) {
      draft.timer = setTimeout(() => check(editor, draft, token), 1200);
    }
  }
  for (const type of ['beforeinput', 'input', 'compositionend']) document.addEventListener(type, typing, true);

  function setEnabled(value) {
    enabled = value;
    drafts = new WeakMap();
    activate(null);
  }
  chrome.runtime.sendMessage({ type: 'status' }).then(reply => setEnabled(reply.enabled));
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.type === 'live') return setEnabled(message.enabled);
    if (message.type !== 'selection') return;
    const selection = getSelection();
    const range = selection.rangeCount && !selection.isCollapsed && selection.getRangeAt(0);
    const start = range && range.startContainer;
    const editor = start && (start.parentElement?.closest(bodySelector) || start.closest?.(bodySelector));
    if (!editor || !editor.contains(range.endContainer) ||
        [...editor.querySelectorAll(excluded)].some(node => range.intersectsNode(node))) {
      return reply({ result: message.change ? 'changed' : null });
    }
    const pageId = draftFor(editor).id;
    const text = selection.toString();
    if (!message.change) return reply({ pageId, result: text });
    if (pageId !== message.pageId || text !== message.change.original) return reply({ result: 'changed' });
    const ok = replace(editor, range.cloneRange(), message.change.replacement);
    reply({ result: ok ? 'sent' : 'unsupported' });
  });
})();
