// Runs inside the LinkedIn page (chrome.scripting.executeScript), so it must be fully
// self-contained: no imports, no references to anything outside the function.
//
// action 'read'  -> finds the open conversation and returns who it is with and what was said.
// action 'write' -> puts `text` into that conversation's message box. It never presses Send:
//                   the person reads the message on LinkedIn and sends it themselves.
//
// LinkedIn draws its chat inside a shadow root (hosted on #interop-outlet), and parts of the
// site inside same-origin frames. An ordinary document.querySelector sees neither, so every
// search here goes through all of them.
//
// LinkedIn's long-standing class names are tried first. When they find nothing (LinkedIn
// renames things), the conversation is located from the message box outwards and its text
// is returned as plain lines for the drafting step to read.

export function linkedInChatInPage(action, text) {
  // ----- every place elements can live: the page, shadow roots, same-origin frames -----

  const SHADOW_HOSTS = /^(ARTICLE|ASIDE|BLOCKQUOTE|BODY|DIV|FOOTER|H[1-6]|HEADER|MAIN|NAV|P|SECTION|SPAN)$/;
  const shadowOf = (el) => {
    if (el.shadowRoot) return el.shadowRoot;
    if (!SHADOW_HOSTS.test(el.tagName) && !el.tagName.includes('-')) return null;
    try {
      // Available to extension scripts; also reaches roots the page created as "closed".
      return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) || null;
    } catch {
      return null;
    }
  };

  const roots = [];
  let shadowRoots = 0;
  let frames = 0;
  const collect = (root) => {
    roots.push(root);
    for (const el of root.querySelectorAll('*')) {
      const shadow = shadowOf(el);
      if (shadow) {
        shadowRoots += 1;
        collect(shadow);
      }
      if (el.tagName === 'IFRAME') {
        let inner = null;
        try {
          inner = el.contentDocument; // null for a frame from another site
        } catch {
          inner = null;
        }
        if (inner && inner.documentElement) {
          frames += 1;
          collect(inner);
        }
      }
    }
  };
  collect(document);

  const queryAll = (selector) => roots.flatMap((root) => [...root.querySelectorAll(selector)]);

  const viewOf = (el) => el.ownerDocument.defaultView || window;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const view = viewOf(el);
    return r.width > 40 && r.height > 8 && r.bottom > 0 && r.top < view.innerHeight && view.getComputedStyle(el).visibility !== 'hidden';
  };
  const area = (el) => {
    const r = el.getBoundingClientRect();
    return r.width * r.height;
  };
  const clean = (value) =>
    (value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  const cleanName = (value) => {
    let name = clean(value).split('\n')[0] || '';
    name = name
      .replace(/\bStatus is (?:online|reachable|offline|away)\b/gi, '')
      .replace(/\((?:she|he|they)[^)]*\)/gi, '')
      .replace(/\s*[•·]\s*(?:1st|2nd|3rd\+?)\b.*$/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return name.length > 1 && name.length <= 60 ? name : '';
  };

  // ----- the message box -----

  const isTextField = (el) => el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
  const typedIn = (el) => clean(isTextField(el) ? el.value : el.innerText);

  const boxes = queryAll('.msg-form__contenteditable, [contenteditable]:not([contenteditable="false"]), textarea').filter((el) => {
    if (!visible(el)) return false;
    if (el.matches('.msg-form__contenteditable')) return true;
    const placeholder = el.parentElement ? el.parentElement.querySelector('[class*="placeholder"]') : null;
    const label = [...['aria-label', 'aria-placeholder', 'data-placeholder', 'placeholder'].map((name) => el.getAttribute(name) || ''), placeholder ? placeholder.textContent : '']
      .join(' ')
      .toLowerCase();
    if (/message/.test(label)) return true;
    if (/comment|post|search/.test(label)) return false;
    return el.getAttribute('role') === 'textbox' && Boolean(el.closest('[class*="msg-"], [class*="messag"], [data-view-name*="messag"]'));
  });

  const inBubble = (el) => Boolean(el.closest('.msg-overlay-conversation-bubble'));
  // What the person last typed or clicked in, wherever it lives.
  const focused = roots.map((root) => root.activeElement).filter(Boolean);
  const byArea = [...boxes].sort((a, b) => area(b) - area(a));
  let box =
    boxes.find((el) => focused.some((active) => el === active || el.contains(active))) ||
    (location.pathname.startsWith('/messaging') ? byArea.find((el) => !inBubble(el)) : null) ||
    byArea[0] ||
    null;

  // ----- the conversation around it -----

  const KNOWN = '.msg-overlay-conversation-bubble, .msg-convo-wrapper, .msg-thread, .scaffold-layout__detail';
  let container = box ? box.closest(KNOWN) : null;
  if (box && !container) {
    const boxTop = box.getBoundingClientRect().top;
    const boxText = typedIn(box).length;
    for (let el = box.parentElement; el && el.tagName !== 'BODY'; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.height >= 240 && r.top < boxTop - 100 && clean(el.innerText).length - boxText >= 30) {
        container = el;
        break;
      }
    }
  }
  if (!box && !container) {
    // A conversation can be open with nothing to type in (for example when replies are closed).
    container = queryAll('.msg-overlay-conversation-bubble, .msg-thread, .msg-s-message-list').find(visible) || null;
  }

  // What was looked through, for the panel to show when nothing is found.
  const seen = { boxes: boxes.length, shadowRoots, frames };

  // ----- write -----

  if (action === 'write') {
    if (!box) return { ok: false, reason: 'no-box', seen };
    const wanted = clean(text).replace(/\s+/g, ' ');
    const placed = () => {
      const now = typedIn(box).replace(/\s+/g, ' ');
      return now.length > 0 && now.includes(wanted.slice(0, 24));
    };

    if (isTextField(box)) {
      // A plain text field: set it the way typing would, so the page's own code notices.
      const proto = box.tagName === 'TEXTAREA' ? viewOf(box).HTMLTextAreaElement.prototype : viewOf(box).HTMLInputElement.prototype;
      box.focus();
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
      return placed() ? { ok: true, via: 'field' } : { ok: false, reason: 'not-placed', seen };
    }

    const doc = box.ownerDocument;
    const root = box.getRootNode();
    const selectAll = () => {
      box.focus();
      const range = doc.createRange();
      range.selectNodeContents(box);
      const selection = (typeof root.getSelection === 'function' && root.getSelection()) || viewOf(box).getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    };

    let via = 'typing';
    // 1. Type it the way a keyboard would, so LinkedIn's editor sees real input events.
    try {
      selectAll();
      doc.execCommand('insertText', false, text);
    } catch {
      // fall through to the next way
    }
    // 2. Hand it over as a paste.
    if (!placed()) {
      via = 'paste';
      try {
        selectAll();
        const data = new DataTransfer();
        data.setData('text/plain', text);
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
      } catch {
        // fall through to the next way
      }
    }
    // 3. Write the paragraphs directly and tell the editor something changed.
    if (!placed()) {
      via = 'direct';
      box.replaceChildren(
        ...text.split('\n').map((line) => {
          const p = doc.createElement('p');
          if (line) p.textContent = line;
          else p.append(doc.createElement('br'));
          return p;
        }),
      );
      box.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    }
    box.focus();
    return placed() ? { ok: true, via } : { ok: false, reason: 'not-placed', seen };
  }

  // ----- read -----

  if (!container) return { ok: false, reason: 'no-chat', seen };

  const messages = [];
  let lastName = '';
  const items = [...container.querySelectorAll('.msg-s-event-listitem')];
  // LinkedIn marks the other person's messages with a class. If no message carries it,
  // sides are told apart by the sender's name instead (see below).
  const sidesMarked = items.some((item) => item.classList.contains('msg-s-event-listitem--other'));
  for (const item of items) {
    const group = item.closest('.msg-s-message-list__event') || item.parentElement;
    const nameEl = group ? group.querySelector('.msg-s-message-group__name, .msg-s-message-group__profile-link') : null;
    if (nameEl && clean(nameEl.textContent)) lastName = cleanName(nameEl.textContent) || lastName;
    const body = item.querySelector('.msg-s-event-listitem__body, .msg-s-event__content');
    const said = clean(body ? body.innerText : '');
    if (!said) continue;
    messages.push({
      who: item.classList.contains('msg-s-event-listitem--other') ? 'them' : 'me',
      name: lastName,
      text: said.slice(0, 1500),
    });
  }

  let rawText = '';
  // LinkedIn's own message list with nothing in it is a conversation that has not started.
  const knownList = container.matches('.msg-s-message-list') || Boolean(container.querySelector('.msg-s-message-list-content, .msg-s-message-list'));
  if (!messages.length && !knownList) {
    // Unknown markup: everything shown in the conversation except what is typed in the box.
    let all = clean(container.innerText);
    const typed = box ? typedIn(box) : '';
    if (typed && all.endsWith(typed)) all = all.slice(0, -typed.length);
    rawText = clean(
      all
        .split('\n')
        .filter((line) => !/^(send|write a message(…|\.\.\.)?|press enter to send|attach.*|open (emoji|gif).*|maximize.*|close.*conversation.*)$/i.test(line.trim()))
        .join('\n'),
    ).slice(-5000);
  }

  const titleEl =
    container.querySelector('.msg-overlay-bubble-header__title, .msg-entity-lockup__entity-title, .msg-thread__link-to-profile, h2') ||
    (location.pathname.startsWith('/messaging') ? queryAll('.msg-entity-lockup__entity-title, .msg-thread h2')[0] : null);
  const lastFromThem = [...messages].reverse().find((message) => message.who === 'them' && message.name);
  const partnerName = cleanName(titleEl ? titleEl.innerText || titleEl.textContent : '') || (lastFromThem ? lastFromThem.name : '');

  if (!sidesMarked && partnerName) {
    const partner = partnerName.toLowerCase();
    for (const message of messages) message.who = message.name && message.name.toLowerCase() === partner ? 'them' : 'me';
  }

  // The line under the name is sometimes only a presence note ("Status is reachable", "Active now"): not a headline.
  const headlineEl = container.querySelector('.msg-overlay-bubble-header__subtitle, .msg-entity-lockup__entity-info, .artdeco-entity-lockup__subtitle');
  let partnerHeadline = clean(headlineEl ? headlineEl.textContent : '')
    .replace(/\bStatus is (?:online|reachable|offline|away)\b/gi, '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) || '';
  if (/^(active\b|mobile\b|available on mobile|online$|offline$|away$|reachable$)/i.test(partnerHeadline)) partnerHeadline = '';
  partnerHeadline = partnerHeadline.slice(0, 160);

  if (!messages.length && !rawText && !partnerName) return { ok: false, reason: 'no-chat', seen };

  return {
    ok: true,
    method: messages.length ? 'known' : 'layout',
    partnerName,
    partnerHeadline,
    messages: messages.slice(-30),
    rawText,
    hasBox: Boolean(box),
    seen,
  };
}
