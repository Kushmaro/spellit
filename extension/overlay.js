function createSpellitOverlay(apply, redraw) {
  const host = document.createElement('div');
  host.id = 'spellit-inline';
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });
  const marks = document.createElement('div');
  const popup = document.createElement('div');
  const style = document.createElement('style');
  style.textContent = `
    button { font: 600 13px/1.4 system-ui; cursor:pointer; padding:7px 12px; border-radius:7px; border:0; background:#efedff; color:#5142ca }
    button:hover { background:#dedaff }
    .line { pointer-events:auto; position:fixed; padding:0; height:7px; border-radius:0; background:transparent; border-bottom:2px solid var(--color) }
    .line:hover { background:color-mix(in srgb, var(--color) 16%, transparent) }
    .card { position:fixed; pointer-events:auto; z-index:1; color:#202132; background:white; border:1px solid #dddde8; border-radius:12px;
      padding:14px; width:min(270px, 85vw); box-sizing:border-box; font:14px/1.45 system-ui; box-shadow:0 6px 25px #17173526; overflow-wrap:anywhere; max-height:70vh; overflow:auto }
    .card:empty { display:none }
    strong { font-size:12px; color:#5142ca }
    p { margin:8px 0 12px; font-size:13px; color:#55586a }
    .fix { margin:7px 0; font-size:16px; font-weight:600; color:#5142ca; white-space:pre-wrap }
    button + button { margin-left:6px; background:white; color:#626479 }
  `;
  popup.className = 'card';
  root.append(style, marks, popup);
  document.body.append(host);

  function close() {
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
    popup.replaceChildren(...children);
    popup.style.left = Math.max(8, Math.min(x, innerWidth - popup.offsetWidth - 8)) + 'px';
    popup.style.top = (y + popup.offsetHeight + 10 < innerHeight ? y + 6 : Math.max(8, y - popup.offsetHeight - 22)) + 'px';
  }

  function notice(message) {
    show(innerWidth - 290, innerHeight, element('strong', 'Spellit'), element('p', message), element('button', 'Close', close));
  }

  function shortcut(event) {
    if (!event.isTrusted || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        event.isComposing || event.key.toLowerCase() !== 's') return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    return !event.repeat;
  }

  // A shortcut and a scheduled live check can overlap. Share the API call.
  const pending = new Map();
  async function proofread(text, manual) {
    if (manual) notice('Checking paragraph…');
    const progress = popup.firstChild;
    if (!pending.has(text)) {
      pending.set(text, chrome.runtime.sendMessage({ type: 'proofread', text, manual })
        .catch(() => null).finally(() => pending.delete(text)));
    }
    const reply = await pending.get(text);
    if (manual && progress === popup.firstChild) {
      close();
      if (reply?.edits?.length === 0) notice('No suggestions for this paragraph.');
    }
    return reply;
  }

  function suggest(item, edit, line) {
    const fix = element('div', edit.replacement);
    fix.dir = 'auto';
    fix.className = 'fix';
    const box = line.getBoundingClientRect();
    show(box.left, box.bottom, element('strong', 'Spellit · ' + edit.category), fix, element('p', edit.reason),
      element('button', 'Accept', () => apply(item, edit)),
      element('button', 'Dismiss', () => {
        edit.dismissed = true;
        close();
        redraw();
      }));
  }

  function underline(item, edit, left, right, bottom) {
    const line = element('button', '', () => suggest(item, edit, line));
    line.className = 'line';
    line.setAttribute('aria-label', edit.category + ' · ' + edit.original);
    const colors = { Spelling: '#e32b51', Grammar: '#385fe0', Clarity: '#9240d1', Punctuation: '#ca7310' };
    line.style.cssText = `left:${left}px;top:${bottom - 5}px;width:${right - left}px;--color:${colors[edit.category]}`;
    marks.append(line);
  }

  document.addEventListener('pointerdown', event => { if (event.target !== host) close(); }, true);
  for (const event of ['scroll', 'resize']) window.addEventListener(event, () => { close(); redraw(); }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); }, true);
  root.addEventListener('mousedown', event => event.preventDefault());
  return { marks, close, show, notice, element, underline, shortcut, proofread };
}
