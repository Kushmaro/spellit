function createSpellitOverlay(apply, redraw) {
  // An extension reload invalidates messaging but leaves the old isolated
  // world's DOM callbacks alive. Retire them before binding the new copy.
  const previous = document.getElementById('spellit-inline');
  const legacyKeys = previous && previous.dataset.spellitKeys !== 'current';
  previous?.dispatchEvent(new Event('spellit-retire'));
  previous?.remove();
  const controller = new AbortController();
  const capture = { capture: true, signal: controller.signal };
  const host = document.createElement('div');
  host.id = 'spellit-inline';
  host.dataset.spellitKeys = legacyKeys ? 'legacy' : 'current';
  host.addEventListener('spellit-retire', () => {
    controller.abort();
    close();
  }, { once: true });
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });
  const marks = document.createElement('div');
  const popup = document.createElement('div');
  const style = document.createElement('style');
  style.textContent = `
    button { font: 600 13px/1.4 system-ui; cursor:pointer; padding:7px 12px; border-radius:7px; border:0; background:#efedff; color:#5142ca }
    button:hover { background:#dedaff }
    .line { pointer-events:auto; position:fixed; padding:0; height:6px; border-radius:0; background:transparent; border-bottom:2px solid #5142ca }
    .line:hover { background:#5142ca22 }
    .card { position:fixed; pointer-events:auto; z-index:1; color:#202132; background:white; border:1px solid #dddde8; border-radius:12px;
      padding:16px; width:min(344px, 90vw); box-sizing:border-box; font:14px/1.45 system-ui; box-shadow:0 6px 25px #17173526; overflow-wrap:anywhere; max-height:70vh; overflow:auto; overscroll-behavior:contain }
    .card:empty { display:none }
    strong { font-size:12px; color:#5142ca }
    p { margin:8px 0 12px; font-size:13px; color:#55586a }
    .fix { margin:9px 0; font-size:16px; line-height:1.55; white-space:pre-wrap }
    ins { background:#efedff; color:#5142ca; font-weight:600; text-decoration:none; border-radius:3px }
    .accept { color:white; background:#5142ca }
    .accept:hover { background:#3f31aa }
    kbd { margin-left:8px; font:500 12px system-ui; opacity:.85 }
    button + button { margin-left:6px; background:white; color:#626479 }
  `;
  popup.className = 'card';
  popup.setAttribute('role', 'region');
  popup.setAttribute('aria-label', 'Spellit');
  root.append(style, marks, popup);
  document.body.append(host);

  let hover;
  let hoverTimer;
  let leaveTimer;
  let correction;
  function close() {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    leaveTimer = null;
    hover = null;
    correction = null;
    popup.replaceChildren();
  }

  function element(tag, text, action) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (action) node.onclick = event => {
      if (event.isTrusted) action();
    };
    return node;
  }

  function show(x, y, ...children) {
    close();
    popup.replaceChildren(...children);
    popup.style.left = Math.max(8, Math.min(x, innerWidth - popup.offsetWidth - 8)) + 'px';
    popup.style.top = (y + popup.offsetHeight + 10 < innerHeight ? y + 6 : Math.max(8, y - popup.offsetHeight - 22)) + 'px';
  }

  function notice(message) {
    show(innerWidth - 290, innerHeight, element('strong', 'Spellit'), element('p', message), element('button', 'Close', close));
  }

  // Pre-1.7 listeners swallow ⌘S keydown until the next navigation. Only
  // use keyup on those tabs, and never handle the same press twice.
  let handledSave = false;
  function shortcut(event) {
    if (!event.isTrusted || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing) return false;
    const key = event.key.toLowerCase();
    if (event.type === 'keyup') {
      if (!legacyKeys || key !== 's') return false;
      if (handledSave) {
        handledSave = false;
        return false;
      }
    } else if (key === 's') {
      handledSave = true;
    }
    if (key !== 's' && !(correction && key === 'd')) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return false;
    if (!correction) return true;
    if (key === 's') correction.accept('shortcut');
    else correction.dismiss();
    return false;
  }

  const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

  function remember(results, text, edits) {
    results.set(text, edits);
    if (results.size > 40) results.delete(results.keys().next().value);
  }

  // When the writer continues with a new sentence, keep the already checked
  // sentences marked and send only the new text. Never split inside a sentence.
  function reviewedPrefix(text, results) {
    let length = 0;
    let edits = [];
    for (const [previous, suggestions] of results) {
      if (previous.length <= length || previous.length >= text.length || !text.startsWith(previous)) continue;
      const last = sentences.segment(text).containing(previous.length - 1);
      const boundary = last.index + last.segment.length;
      if (!text.slice(previous.length, boundary).trim()) {
        length = boundary;
        edits = suggestions;
      }
    }
    return { length, edits };
  }

  function reviewed(text, results) {
    if (results.has(text)) return { length: text.length, edits: results.get(text) };
    return reviewedPrefix(text, results);
  }

  // Fixes covered by a tone or clarity rewrite stay hidden until it is
  // dismissed. Keep in step with uncovered() in checker.js.
  const rank = edit => ({ Tone: 2, Clarity: 1 })[edit.category] ?? 0;
  const overlaps = (a, b) => a.start < b.end && a.end > b.start;
  function visible(text, results, allowed = () => true) {
    const open = reviewed(text, results).edits.filter(edit => !edit.dismissed && allowed(edit));
    return open.filter(edit => !open.some(other => rank(other) > rank(edit) && overlaps(other, edit)));
  }

  function accepted(text, edit, results) {
    const { length, edits } = reviewed(text, results);
    if (!edits.includes(edit)) return;
    // Keep offsets for the portion already reviewed. Any new suffix still needs checking.
    const revised = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end, length);
    const shift = edit.replacement.length - edit.original.length;
    remember(results, revised, edits.filter(other => other !== edit && !overlaps(other, edit)).map(other => other.start < edit.end ? other :
      { ...other, start: other.start + shift, end: other.end + shift }));
  }

  // A shortcut and a scheduled live check can overlap. Share the API call.
  let pending = new Map();
  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'live') pending = new Map();
  });
  async function proofread(text, manual, results) {
    const cached = results.get(text);
    if (manual && cached?.length) {
      close();
      for (const edit of cached) edit.dismissed = false;
      return { edits: cached };
    }
    const prefix = reviewedPrefix(text, results);
    const input = text.slice(prefix.length);
    if (!input.trim()) return { edits: prefix.edits };
    if (manual) notice('Checking paragraph…');
    const progress = popup.firstChild;
    const requests = pending;
    if (!requests.has(input)) {
      requests.set(input, chrome.runtime.sendMessage({ type: 'proofread', text: input, manual })
        .catch(() => null).finally(() => requests.delete(input)));
    }
    let reply = await requests.get(input);
    if (requests !== pending) return;
    if (prefix.length && reply?.edits) {
      const shifted = reply.edits.map(edit => ({ ...edit, start: edit.start + prefix.length, end: edit.end + prefix.length }));
      reply = { ...reply, edits: [...prefix.edits, ...shifted] };
    }
    if (manual && progress === popup.firstChild) {
      close();
      if (reply?.edits?.length === 0) notice(reply.skipped
        ? 'Spellit couldn’t locate the suggested change. Try selecting a shorter passage in the side panel.'
        : 'No suggestions for this paragraph.');
    }
    return reply;
  }

  function actionButton(label, key, action) {
    const button = element('button', label, action);
    button.setAttribute('aria-keyshortcuts', 'Meta+' + key);
    const hint = element('kbd', '⌘' + key);
    hint.setAttribute('aria-hidden', 'true');
    button.append(hint);
    return button;
  }

  function suggest(item, edit, line) {
    const parts = sentences.segment(item.text);
    const first = parts.containing(edit.start);
    const last = parts.containing(edit.end - 1);
    const fix = element('div', '');
    fix.append(item.text.slice(first.index, edit.start).trimStart(), element('ins', edit.replacement),
      item.text.slice(edit.end, last.index + last.segment.length).trimEnd());
    fix.dir = 'auto';
    fix.className = 'fix';
    const box = line.getBoundingClientRect();
    const accept = (trigger = 'click') => apply(item, edit, trigger);
    const dismiss = () => {
      edit.dismissed = true;
      close();
      redraw();
    };
    const acceptButton = actionButton('Accept', 'S', accept);
    acceptButton.className = 'accept';
    show(box.left - 16, box.bottom, element('strong', 'Spellit · ' + edit.category), fix, element('p', edit.reason),
      acceptButton, actionButton('Dismiss', 'D', dismiss));
    correction = { accept, dismiss };
  }

  function underline(item, edit, left, right, top, bottom) {
    const line = element('button', '', () => suggest(item, edit, line));
    line.className = 'line';
    line.setAttribute('aria-label', edit.category + ' · ' + edit.original);
    line.style.cssText = `left:${left}px;top:${bottom - 4}px;width:${right - left}px`;
    line.containsPoint = (x, y) => left <= x && x <= right && top <= y && y <= bottom + 2;
    line.preview = () => suggest(item, edit, line);
    marks.append(line);
  }

  // Hit-test the word without placing a click-blocking layer over the text.
  // Leave time to cross the gap between the word and the suggestion.
  document.addEventListener('pointermove', event => {
    if (event.buttons || event.pointerType === 'touch' || (!hover && (!marks.childElementCount || popup.firstChild))) return;
    if (event.composedPath().includes(popup)) {
      clearTimeout(leaveTimer);
      leaveTimer = null;
      return;
    }
    const line = Array.prototype.find.call(marks.children, node => node.containsPoint(event.clientX, event.clientY));
    if (!line) {
      clearTimeout(hoverTimer);
      if (hover && !popup.firstChild) hover = null;
      if (hover && !leaveTimer) leaveTimer = setTimeout(close, 300);
      return;
    }
    clearTimeout(leaveTimer);
    leaveTimer = null;
    if (hover === line) return;
    clearTimeout(hoverTimer);
    hover = line;
    hoverTimer = setTimeout(() => {
      if (!line.isConnected) return close();
      line.preview();
      hover = line;
    }, 160);
  }, capture);

  document.addEventListener('pointerdown', event => { if (event.target !== host) close(); }, capture);
  for (const event of ['scroll', 'resize']) window.addEventListener(event, e => {
    if (e.target !== popup) { close(); redraw(); }
  }, capture);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') close();
    else if (correction && (event.target === host || event.target === document.body)) shortcut(event);
  }, capture);
  root.addEventListener('mousedown', event => event.preventDefault());
  return { marks, close, show, notice, element, underline, shortcut, proofread, visible, remember, accepted, capture, legacyKeys };
}
