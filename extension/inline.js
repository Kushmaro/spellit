(() => {
  if (globalThis.spellitActive || !location.href.startsWith('https://docs.google.com/document/')) return;
  globalThis.spellitActive = true;
  registerSelection();
  const selector = '.kix-canvas-tile-text g[role="paragraph"]';
  const measure = document.createElement('canvas').getContext('2d');
  const results = new Map();
  const { marks, close, show, notice, element, underline, shortcut, proofread, reviewed, remember, accepted,
    capture, legacyKeys } = createSpellitOverlay(apply, redraw);

  let enabled = false;
  let live = false;
  let editor;
  let before;
  const typingLines = new Set();
  let generation = 0;
  let timer;
  let frame;
  let version = 0;
  let composing = false;
  let applying = false;
  let pasteCheck;
  let currentUrl = location.href;

  // A Docs paragraph can contain many font runs and wrapped lines.
  function paragraph(group) {
    const runs = [];
    let text = '';
    for (const rect of group.querySelectorAll('rect[aria-label]')) {
      const value = rect.getAttribute('aria-label');
      const box = rect.getBoundingClientRect();
      if (!value || !box.width) continue;
      const last = runs.at(-1)?.box;
      if (last && (box.top > last.top + last.height / 2 || box.left > last.right + 2)
          && !/[\s-]$/u.test(text) && !/^\s/u.test(value)) text += ' ';
      runs.push({ rect, box, value, start: text.length });
      text += value;
    }
    return { text, runs, group };
  }

  function ranges(runs, edit) {
    const boxes = [];
    for (const { rect, box, value, start } of runs) {
      const from = Math.max(0, edit.start - start);
      const to = Math.min(value.length, edit.end - start);
      if (to <= from) continue;
      measure.font = rect.dataset.fontCss || getComputedStyle(rect).font;
      const scale = box.width / measure.measureText(value).width;
      const prefix = measure.measureText(value.slice(0, from)).width * scale;
      const end = measure.measureText(value.slice(0, to)).width * scale;
      const rtl = /^[^a-zA-Z\u0590-\u08ff]*[\u0590-\u08ff]/u.test(value);
      const x = rtl ? box.right - prefix : box.left + prefix;
      const x2 = rtl ? box.right - end : box.left + end;
      boxes.push({ x, x2, y: box.top + box.height / 2, top: box.top, bottom: box.bottom });
    }
    return boxes;
  }

  function draw() {
    frame = null;
    marks.replaceChildren();
    if (!enabled || !results.size || applying) return;
    const viewport = editor.getBoundingClientRect();
    for (const group of editor.querySelectorAll(selector)) {
      const bounds = group.getBoundingClientRect();
      if (bounds.bottom < viewport.top || bounds.top > viewport.bottom) continue;
      const item = paragraph(group);
      for (const edit of reviewed(item.text, results).edits) {
        if (edit.dismissed) continue;
        for (const { x, x2, top, bottom } of ranges(item.runs, edit)) {
          if (bottom < viewport.top + 6 || bottom > viewport.bottom) continue;
          const left = Math.max(viewport.left, Math.min(x, x2));
          const right = Math.min(viewport.right, Math.max(x, x2));
          if (right <= left) continue;
          underline(item, edit, left, right, top, bottom);
        }
      }
    }
  }

  function redraw() {
    if (!frame && enabled && results.size) frame = requestAnimationFrame(draw);
  }

  // Let Docs select through its own mouse handler, then verify the exact
  // selected text synchronously in accessSelection before sending any paste.
  async function apply(item, edit) {
    close();
    if (applying || !enabled) return;
    clearTimeout(pasteCheck);
    if (!item.group.isConnected) {
      // Docs can replace the canvas nodes while the preview is open.
      const matches = paragraphs().filter(current => current.text === item.text);
      if (matches.length !== 1) return notice('The document moved. Hover over the underline again.');
      item = matches[0];
    }
    const fresh = paragraph(item.group);
    const boxes = ranges(fresh.runs, edit);
    if (item.text !== fresh.text || !boxes.length) {
      return notice('The text changed. Please review the updated paragraph.');
    }
    const first = boxes[0];
    const last = boxes.at(-1);
    const target = item.group.closest('.kix-canvas-tile-text').parentElement;
    const start = { clientX: first.x + 0.5, clientY: first.y };
    const end = { clientX: last.x2 + 0.5, clientY: last.y };
    const token = version;
    const mouse = (type, point) => target.dispatchEvent(new MouseEvent(type, {
      view: window, bubbles: true, cancelable: true, detail: 1, buttons: type === 'mouseup' ? 0 : 1, ...point
    }));
    applying = true;
    marks.replaceChildren();
    mouse('mousedown', start);
    mouse('mousemove', end);
    await new Promise(requestAnimationFrame);
    mouse('mouseup', end);
    await new Promise(requestAnimationFrame);
    applying = false;
    redraw();
    if (version !== token || !enabled) return;
    const outcome = accessSelection({ original: edit.original, replacement: edit.replacement });
    function offerCopy(message) {
      show(first.x, first.bottom, element('p', message),
        element('button', 'Copy fix', async () => {
          try {
            await navigator.clipboard.writeText(edit.replacement);
            close();
          } catch {
            notice('Chrome blocked copying. Suggested text — ' + edit.replacement);
          }
        }), element('button', 'Close', close));
    }
    if (outcome !== 'sent') return offerCopy('Spellit couldn’t verify the selection. Select the original text and paste the correction.');
    accepted(item.text, edit, results);
    // The canvas can lag behind a successful paste. Only offer a manual
    // fix if the same paragraph AND the exact selection remain unchanged.
    pasteCheck = setTimeout(() => {
      if (version !== token || !enabled || !item.group.isConnected) return;
      if (paragraph(item.group).text === item.text && accessSelection() === edit.original) {
        offerCopy('The original text still appears selected. Check the paragraph before pasting the fix.');
      }
    }, 2000);
  }

  function paragraphs() {
    return [...editor.querySelectorAll(selector)].map(paragraph);
  }

  // Clipboard text can include list markers, tabs and directional controls
  // that are absent from the canvas. Only normalize for finding a paragraph.
  function selectionKey(text) {
    return text.replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
      .replace(/^(?:[•◦▪●]|\d+[.)])\s+/u, '').replace(/\s+/gu, ' ');
  }

  function checkCurrent() {
    const selected = selectionKey(accessSelection() || '');
    const carets = editor.querySelectorAll('.kix-cursor-caret');
    const caret = carets.length === 1 && carets[0].getBoundingClientRect();
    const matches = paragraphs().filter(item => {
      if (!item.text.trim()) return false;
      if (selected) return selectionKey(item.text).includes(selected);
      if (!caret?.height) return false;
      const y = caret.top + caret.height / 2;
      return item.runs.some(({ box }) => box.top <= y && y <= box.bottom);
    });
    if (new Set(matches.map(item => item.text)).size !== 1) return notice('Select one paragraph in Docs and press ⌘S again.');
    checkParagraphs([matches[0]], true);
  }

  function check() {
    const baseline = before;
    before = null;
    if (!enabled || !baseline || composing || currentUrl !== location.href) return;
    const groups = paragraphs();
    if (!groups.length) return notice('Spellit couldn’t read this Docs layout. Try refreshing the tab or use the side panel.');
    const caret = editor.querySelector('.kix-cursor-caret')?.getBoundingClientRect();
    const changed = groups.filter(({ text }) => text.trim() && !baseline.has(text) && !results.has(text));
    const nearCaret = changed.filter(({ group }) => {
      const box = group.getBoundingClientRect();
      return !caret?.height || (box.top <= caret.bottom + 24 && box.bottom >= caret.top - 24) ||
        [...typingLines].some(y => box.top <= y - editor.scrollTop + 24 && box.bottom >= y - editor.scrollTop - 24);
    });
    typingLines.clear();
    checkParagraphs(nearCaret.slice(0, 3), false);
  }

  async function checkParagraphs(items, manual) {
    const token = version;
    const session = generation;
    for (const { text, group } of items) {
      if (session !== generation || !enabled) return;
      if (token !== version && (!group.isConnected || paragraph(group).text !== text)) continue;
      if (!manual && results.has(text)) continue;
      if (text.length > 4000) return notice('This paragraph is too long for inline checking. Use the side panel.');
      const reply = await proofread(text, manual, results);
      if (session !== generation || !enabled) return;
      // Typing in another paragraph must not discard this paragraph's result.
      if (token !== version && !paragraphs().some(item => item.text === text)) continue;
      if (!reply) return notice('Refresh this tab to reconnect Spellit.');
      if (reply.error) return notice(reply.error);
      if (!reply.edits) return;
      remember(results, text, reply.edits);
      redraw();
    }
  }

  function typing(event) {
    if (!enabled || !editor || !event.isTrusted) return;
    if (event.type === 'keydown' || event.type === 'keyup') {
      if (!composing && !applying && shortcut(event)) return checkCurrent();
      if (event.type === 'keyup') return;
      if (event.key === 'Escape') close();
      if (event.ctrlKey || event.metaKey || (event.key.length !== 1 &&
          !['Enter', 'Backspace', 'Delete'].includes(event.key))) return;
    }
    if (event.type === 'compositionstart') composing = true;
    if (event.type === 'compositionend') composing = false;
    version++;
    close();
    if (!live) return;
    if (!before) {
      typingLines.clear();
      before = new Set(paragraphs().map(item => item.text));
    }
    const caret = editor.querySelector('.kix-cursor-caret')?.getBoundingClientRect();
    if (caret?.height) typingLines.add(caret.top + caret.height / 2 + editor.scrollTop);
    clearTimeout(timer);
    if (!composing) timer = setTimeout(check, 1200);
  }

  let input;
  function attach() {
    const next = document.querySelector('.docs-texteventtarget-iframe')?.contentDocument;
    if (!next || next === input) return;
    input = next;
    for (const event of ['keydown', 'beforeinput', 'paste', 'cut', 'compositionstart', 'compositionend']) {
      input.defaultView.addEventListener(event, typing, capture);
    }
    if (legacyKeys) input.defaultView.addEventListener('keyup', typing, capture);
  }

  function reset() {
    generation++;
    version++;
    typingLines.clear();
    before = null;
    composing = false;
    clearTimeout(timer);
    results.clear();
    marks.replaceChildren();
    close();
  }

  function setup() {
    const next = document.querySelector('.kix-appview-editor');
    if (next !== editor || currentUrl !== location.href) {
      editor = next;
      currentUrl = location.href;
      reset();
    }
    if (editor) attach();
  }

  const observer = new MutationObserver(records => {
    setup();
    if (records.some(record => record.target.closest?.('.kix-canvas-tile-text') ||
        record.type === 'childList' && editor?.contains(record.target))) redraw();
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'transform'] });
  capture.signal.addEventListener('abort', () => {
    enabled = false;
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(pasteCheck);
    reset();
  });
  document.addEventListener('load', event => {
    if (event.target.matches?.('.docs-texteventtarget-iframe')) attach();
  }, capture);
  chrome.runtime.onMessage.addListener(message => {
    if (message.type !== 'live') return;
    reset();
    enabled = message.enabled;
    live = message.live;
  });
  setup();
  chrome.runtime.sendMessage({ type: 'status' }).then(reply => {
    enabled = reply.enabled;
    live = reply.live;
  });
})();
