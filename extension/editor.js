// Check a page's own text editors. A site describes its editors with:
//   app       name used in messages
//   editor    selector for a whole draft, matched from the focused element
//   excluded  selector for content that is never read
//   blocks    optional selector for the editable paragraphs within a draft
//   locked    optional selector for text to read but never change
//   equations optional selector for inline content to send as a placeholder
function createSpellitEditor({ app, editor: editorSelector, excluded, blocks, locked, equations }) {
  if (globalThis.spellitActive) return;
  globalThis.spellitActive = true;
  const { marks, close, notice, underline, shortcut, proofread, visible, remember, accepted,
    capture, legacyKeys } = createSpellitOverlay(apply, redraw);
  let drafts = new WeakMap();
  let active;
  let enabled = false;
  let live = false;
  let applying = false;
  let frame;

  function draftFor(editor) {
    if (!drafts.has(editor)) drafts.set(editor, { id: crypto.randomUUID(), results: new Map(), version: 0 });
    return drafts.get(editor);
  }

  // Editors can live inside shadow roots, where events and focus are
  // retargeted to the host. Look through open roots.
  const targetOf = event => event.composedPath()[0];
  const editorFor = node => (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.(editorSelector);
  // One editable area can wrap a whole page, so its events name the wrapper.
  // Use the text cursor to find the draft inside.
  function editorOf(event) {
    const target = targetOf(event);
    const anchor = target.isContentEditable && selectionIn(target).anchorNode;
    return editorFor(target) ?? (anchor && target.contains(anchor) ? editorFor(anchor) : null) ?? null;
  }
  const isPlain = editor => editor.tagName === 'TEXTAREA';
  function focused() {
    let node = document.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    return node;
  }

  // Markdown in a text area. Each line is a paragraph. Skip fenced and
  // indented code, quotes, tables and HTML comments. This is not a full
  // Markdown parser: where one could read the text either way, skip the rest
  // of the draft instead of risking sending code.
  const listMark = /^(?:[-*+]|\d{1,9}[.)])(?: +|$)/;
  const tableRule = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
  function expandTabs(line) {
    let text = '';
    for (const char of line) text += char === '\t' ? ' '.repeat(4 - text.length % 4) : char;
    return text;
  }

  function plainParagraphs(editor) {
    const items = [];
    const lines = editor.value.split('\n');
    let start = 0;
    let fence;
    let table = false;
    let comment = false;
    let listed = false;
    let unsure = false;

    function isProse(line, next) {
      let rest = expandTabs(line);
      let column = rest.search(/\S/);
      if (column < 0) return table = false;
      if (fence) {
        // A line left of a list item's content ends the item and its code.
        if (column >= fence.column || !fence.inItem) {
          const mark = rest.match(/^\s*(`{3,}|~{3,})\s*$/)?.[1];
          if (mark?.startsWith(fence.mark)) {
            const depth = column - fence.base;
            if (fence.exact ? column === fence.column : depth < 4) fence = null;
            else if (fence.exact) unsure = true;
          } else if (fence.exact && column < fence.column) unsure = true;
          return false;
        }
        fence = null;
      }
      if (comment) {
        comment = !line.includes('-->');
        return false;
      }
      const indented = column >= 4;
      let ordered = false;
      let inItem = false;
      let code = false;
      rest = rest.slice(column);
      for (let mark; !indented && (mark = rest.match(listMark)?.[0]);) {
        listed = inItem = true;
        ordered ||= /^\d/.test(mark) && parseInt(mark) !== 1;
        // Five or more spaces after the marker start indented code.
        code ||= mark.length - mark.trimEnd().length > 4;
        column += mark.length;
        rest = rest.slice(mark.length);
      }
      const open = rest.match(/^(`{3,}(?=[^`]*$)|~{3,})/)?.[1];
      if (open && !code && (listed || !indented)) {
        // Only a list can move the edge that the closing fence is measured from.
        const exact = listed && !inItem && column > 0;
        fence = { mark: open, column, inItem, exact, base: inItem ? column : 0 };
        unsure ||= ordered;
        return false;
      }
      if (line.lastIndexOf('<!--') > line.lastIndexOf('-->')) {
        if (rest.startsWith('<!--') && !inItem && (!column || (!listed && !indented))) comment = true;
        else unsure = true;
      }
      if (/<(pre|script|style|textarea)\b(?!.*<\/\1>)/i.test(line)) unsure = true;
      table ||= line.includes('|') && tableRule.test(next ?? '');
      return !!rest && !indented && !code && !table && !line.includes('<!--') && !/^[>|]/.test(rest);
    }

    lines.forEach((line, at) => {
      if (!unsure && isProse(line, lines[at + 1]) && !unsure) {
        items.push({ editor, index: items.length, text: line, start, line: at });
      }
      start += line.length + 1;
    });
    return items;
  }

  // Lay out the same text invisibly to find where words sit in a text area.
  function plainBoxes(item, edit) {
    const { editor } = item;
    const style = getComputedStyle(editor);
    const mirror = document.createElement('div');
    for (const name of ['font', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'tabSize',
      'padding', 'borderWidth', 'borderStyle', 'direction', 'textAlign', 'wordBreak', 'overflowWrap']) mirror.style[name] = style[name];
    const box = editor.getBoundingClientRect();
    Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', boxSizing: 'border-box',
      left: box.left + 'px', top: box.top - editor.scrollTop + 'px',
      // Leave out the scrollbar, which narrows the real text.
      width: editor.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + 'px' });
    mirror.textContent = editor.value;
    marks.append(mirror);
    const range = document.createRange();
    range.setStart(mirror.firstChild, item.start + edit.start);
    range.setEnd(mirror.firstChild, item.start + edit.end);
    const boxes = [...range.getClientRects()];
    mirror.remove();
    return boxes;
  }

  // Group inline formatting into paragraphs, keeping text-node offsets so
  // decorations never need to be inserted into the outgoing message.
  function paragraphs(editor) {
    if (isPlain(editor)) return plainParagraphs(editor);
    const items = [];
    let item;
    let current;
    const begin = () => {
      item = { editor, index: items.length, text: '', runs: [], locked: [], block: current };
      items.push(item);
    };
    function visit(node, fixed) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.length) return;
        if (!item) begin();
        if (fixed) item.locked.push({ start: item.text.length, end: item.text.length + node.length });
        item.runs.push({ node, start: item.text.length });
        item.text += node.data.replaceAll('\u00a0', ' ');
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (equations && node.matches(equations)) {
        // Keep the sentence whole without sending the equation.
        if (!item) begin();
        item.locked.push({ start: item.text.length, end: item.text.length + '[equation]'.length });
        item.text += '[equation]';
        return;
      }
      if (locked && node.matches(locked)) return node.childNodes.forEach(child => visit(child, true));
      if (node.matches(excluded) || node.tagName === 'BR' || !node.getClientRects().length) {
        item = null;
        return;
      }
      const block = node.matches('div,p,li,pre,td,th,h1,h2,h3,h4,h5,h6,section');
      if (block) item = null;
      node.childNodes.forEach(child => visit(child, fixed));
      if (block) item = null;
    }
    if (!blocks) editor.childNodes.forEach(child => visit(child));
    else for (const block of editor.querySelectorAll(blocks)) {
      item = null;
      current = block;
      if (!block.closest(excluded)) block.childNodes.forEach(child => visit(child));
    }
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

  // Paragraphs with the same text share results, but not mentions.
  const unlocked = item => edit => !item.locked?.some(range => range.start < edit.end && range.end > edit.start);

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
        for (const edit of visible(item.text, results, unlocked(item))) {
          const boxes = isPlain(active) ? plainBoxes(item, edit) : rangeFor(item, edit).getClientRects();
          for (const box of boxes) {
            // Skip lines hidden behind another window or a scroll boundary.
            const hit = active.getRootNode().elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            if (box.width && active.contains(hit)) underline(item, edit, box.left, box.right, box.top, box.bottom);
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

  // Chrome's editing command keeps the change in the page's undo stack and
  // emits the input event used for autosave. Only replace the checked range.
  function replace(editor, range, replacement) {
    if (!editor.isConnected) return false;
    const plain = isPlain(editor);
    const host = plain ? editor : (range.startContainer.parentElement || editor).closest('[contenteditable="true"]');
    if (!host || (plain ? editor.readOnly || editor.disabled : !host.isContentEditable)) return false;
    // A page can put one editing host around another. Keep focus if it is already inside.
    if (!focused()?.contains(host)) host.focus({ preventScroll: true });
    if (!focused()?.contains(host)) return false;
    if (plain) editor.setSelectionRange(range.start, range.end);
    else {
      if (!host.contains(range.commonAncestorContainer)) return false;
      const selection = selectionIn(editor);
      selection.removeAllRanges();
      selection.addRange(range);
    }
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
    if (fresh?.text !== item.text || !unlocked(fresh)(edit)) return notice('The draft changed. Review the updated text first.');
    const range = isPlain(active) ? { start: fresh.start + edit.start, end: fresh.start + edit.end } : rangeFor(fresh, edit);
    const current = isPlain(active) ? active.value.slice(range.start, range.end) : range.toString().replaceAll('\u00a0', ' ');
    if (current !== edit.original || !replace(active, range, edit.replacement)) {
      return notice(app + ' couldn’t apply the suggestion. Edit the text manually.');
    }
    const { results } = draftFor(item.editor);
    accepted(item.text, edit, results);
    redraw();
  }

  function check(editor, draft) {
    const pending = draft.pending;
    draft.pending = null;
    if (!enabled || drafts.get(editor) !== draft || !editor.isConnected || !editor.getClientRects().length) return;
    const changed = paragraphs(editor).filter(({ text }) => pending.has(text) && !draft.results.has(text));
    checkParagraphs(editor, draft, changed.slice(0, 3), false);
  }

  async function checkParagraphs(editor, draft, items, manual) {
    const token = draft.version;
    for (const { text, index } of items) {
      if (draft.version !== token || !editor.isConnected || paragraphs(editor)[index]?.text !== text) return;
      if (text.length > 4000) return notice('This paragraph is too long for inline checking. Use the side panel.');
      const reply = await proofread(text, manual, draft.results);
      if (draft.version !== token || drafts.get(editor) !== draft || !editor.isConnected || !enabled) return;
      if (!reply || reply.error) return notice(reply?.error || 'Refresh ' + app + ' to reconnect Spellit.');
      if (!reply.edits) return;
      remember(draft.results, text, reply.edits);
      if (editor === active) redraw();
    }
  }

  document.addEventListener('focusin', event => {
    if (enabled && event.target.id !== 'spellit-inline') activate(editorOf(event));
  }, capture);
  document.addEventListener('focusout', event => {
    // Moving between blocks of one draft keeps it active.
    const target = targetOf(event);
    if (active && (active.contains(target) || target.contains(active)) && !active.contains(event.relatedTarget)) activate(null);
  }, capture);

  function selectionIn(node) {
    const root = node?.getRootNode();
    return root?.getSelection ? root.getSelection() : getSelection();
  }

  function draftSelection() {
    const node = focused();
    if (node && isPlain(node)) {
      const { selectionStart: start, selectionEnd: end } = node;
      return node.matches(editorSelector) ? { editor: node, range: { start, end, collapsed: start === end } } : {};
    }
    const selection = selectionIn(node);
    const range = selection.rangeCount && selection.getRangeAt(0);
    const editor = range && editorFor(range.startContainer);
    if (!editor || !editor.contains(range.endContainer) ||
        (blocks && !blockAt(range.startContainer)?.contains(range.endContainer)) ||
        [...editor.querySelectorAll(equations ? excluded + ',' + equations : excluded)].some(node => range.intersectsNode(node))) return {};
    return { editor, range };
  }

  function selectedText({ editor, range }) {
    return isPlain(editor) ? editor.value.slice(range.start, range.end) : selectionIn(editor).toString();
  }

  function touches(item, range) {
    return item.runs ? item.runs.some(run => range.intersectsNode(run.node))
      : item.start <= range.end && item.start + item.text.length >= range.start;
  }

  function onShortcut(event) {
    if (!enabled || applying || !editorOf(event) || !shortcut(event)) return;
    const { editor, range } = draftSelection();
    const items = editor && editor === editorOf(event) ?
      paragraphs(editor).filter(item => item.text.trim() && touches(item, range)) : [];
    if (items.length !== 1) return notice('Select one paragraph in your draft and press ⌘S again.');
    activate(editor);
    checkParagraphs(editor, draftFor(editor), items, true);
  }
  window.addEventListener('keydown', onShortcut, capture);
  if (legacyKeys) window.addEventListener('keyup', onShortcut, capture);

  // Capture changes during the edit itself. The page can insert unrelated
  // content between keystrokes or while waiting for the typing pause.
  // Notion names each block, and keeps the name when it redraws the block.
  const blockAt = node => (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.(blocks);
  const blockKey = block => block?.closest('[data-block-id]')?.dataset.blockId ?? block;

  // Which paragraphs did this edit change? Closing a code fence turns the
  // lines below it into prose, and someone else can change another block
  // meanwhile. The writer edited neither.
  function editedIn(editor, { before, edited }) {
    if (blocks) return ({ text, block }) => !before.includes(text) && edited.has(blockKey(block));
    if (!isPlain(editor)) return ({ text }) => !before.includes(text);
    const after = editor.value.split('\n');
    const shorter = Math.min(before.length, after.length);
    let first = 0;
    while (first < shorter && before[first] === after[first]) first++;
    let same = 0;
    while (same < shorter - first && before.at(-1 - same) === after.at(-1 - same)) same++;
    return ({ line }) => line >= first && line < after.length - same;
  }

  function captureEdit(editor, draft) {
    if (!draft.before) return;
    const edited = editedIn(editor, draft);
    draft.pending = new Set(paragraphs(editor).filter(item => item.text.trim() &&
      (edited(item) || draft.pending?.has(item.text))).map(item => item.text));
    draft.before = null;
    draft.edited = null;
  }

  function typing(event) {
    if (!enabled || applying || !event.isTrusted) return;
    const editor = editorOf(event);
    if (!editor) return;
    activate(editor);
    const draft = draftFor(editor);
    close();
    draft.version++;
    // Typing in a text area changes no elements, so nothing else redraws it.
    if (isPlain(editor)) redraw();
    if (!live) return;
    if (event.type === 'beforeinput') {
      draft.before ??= isPlain(editor) ? editor.value.split('\n') : paragraphs(editor).map(item => item.text);
      if (blocks) {
        draft.edited ??= new Set();
        draft.edited.add(blockKey(blockAt(selectionIn(editor).anchorNode)));
      }
      // Some editors cancel the browser's edit and draw their own, so no input
      // event follows.
      const { isComposing } = event;
      setTimeout(() => {
        if (!draft.before) return;
        captureEdit(editor, draft);
        schedule(editor, draft, isComposing);
      }, 50);
      return;
    }
    if (event.type === 'input') captureEdit(editor, draft);
    schedule(editor, draft, event.isComposing);
  }

  function schedule(editor, draft, composing) {
    clearTimeout(draft.timer);
    if (!composing && draft.pending?.size) draft.timer = setTimeout(() => check(editor, draft), 1200);
  }
  for (const type of ['beforeinput', 'input', 'compositionend']) document.addEventListener(type, typing, capture);
  capture.signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    setEnabled({ enabled: false, live: false });
  });

  function setEnabled(settings) {
    enabled = settings.enabled;
    live = settings.live;
    drafts = new WeakMap();
    activate(null);
  }
  chrome.runtime.sendMessage({ type: 'status' }).then(setEnabled);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.type === 'live') return setEnabled(message);
    if (message.type === 'revoked' && message.app === app) return setEnabled({ enabled: false, live: false });
    if (message.type !== 'selection') return;
    const { editor, range } = draftSelection();
    if (!editor || range.collapsed) {
      return reply({ result: message.change ? 'changed' : null });
    }
    const pageId = draftFor(editor).id;
    const text = selectedText({ editor, range });
    if (!message.change) return reply({ pageId, result: text });
    if (pageId !== message.pageId || text !== message.change.original) return reply({ result: 'changed' });
    // Plain text would replace a mention or link inside the selection.
    if (locked && !isPlain(editor) && [...editor.querySelectorAll(locked)].some(node => range.intersectsNode(node))) {
      return reply({ result: 'locked' });
    }
    const ok = replace(editor, isPlain(editor) ? range : range.cloneRange(), message.change.replacement);
    reply({ result: ok ? 'sent' : 'unsupported' });
  });
}
