// Runs inside the LinkedIn tab through chrome.scripting.executeScript, so it must be
// self-contained: it is serialised and cannot see anything outside its own body.
//
// It finds the post that fills most of the screen and returns its text and author.
// LinkedIn changes its markup often, so there are three ways in, tried in this order:
//   1. text the user has selected on the page
//   2. known post containers
//   3. a layout guess: the block under the middle of the screen that sits in a
//      vertical list of similar blocks (which is what a feed is)
export async function extractPostInPage() {
  const vh = window.innerHeight || document.documentElement.clientHeight;

  const clean = (s) =>
    (s || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const textOf = (el) => clean(el ? el.innerText || el.textContent : '');
  const visibleHeight = (r) => Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));

  const POST_SELECTORS = [
    // LinkedIn's current design: class names are scrambled, these attributes are not.
    '[role="listitem"][componentkey^="update-card"]',
    '[role="listitem"][componentkey]',
    // The older design, still served on some pages and accounts.
    'div.feed-shared-update-v2',
    'div[data-urn^="urn:li:activity"]',
    'div[data-urn^="urn:li:ugcPost"]',
    'div[data-urn^="urn:li:share"]',
    'div[data-id^="urn:li:activity"]',
    'div[data-id^="urn:li:ugcPost"]',
    '[data-view-name="feed-full-update"]',
    'article[data-activity-urn]',
    'article.main-feed-activity-card',
    'div.occludable-update',
  ];

  function postsBySelector() {
    const found = new Set();
    for (const selector of POST_SELECTORS) {
      try {
        document.querySelectorAll(selector).forEach((el) => found.add(el));
      } catch {
        // an invalid selector in some browser is not worth failing over
      }
    }
    const onScreen = [...found].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.height > 80 && r.width > 200 && visibleHeight(r) > 40;
    });
    // Several selectors match wrappers of the same post; keep the outermost of each.
    return onScreen.filter((el) => !onScreen.some((other) => other !== el && other.contains(el)));
  }

  // LinkedIn wraps each post in a wrapper with "display: contents", which has no box of
  // its own. For layout purposes such wrappers do not exist: look through them.
  const isBoxless = (el) => getComputedStyle(el).display === 'contents';
  function layoutParent(el) {
    let parent = el.parentElement;
    while (parent && parent !== document.body && isBoxless(parent)) parent = parent.parentElement;
    return parent;
  }
  function layoutChildren(parent, out = []) {
    for (const child of parent.children) {
      if (isBoxless(child)) layoutChildren(child, out);
      else out.push(child);
    }
    return out;
  }

  function looksLikeFeedItem(el) {
    if (isBoxless(el)) return false;
    const parent = layoutParent(el);
    if (!parent) return false;
    const r = el.getBoundingClientRect();
    if (r.height < 150 || r.width < 280 || r.height > vh * 8) return false;
    const length = (el.innerText || '').trim().length;
    if (length < 80 || length > 9000) return false;
    let similar = 0;
    for (const sibling of layoutChildren(parent)) {
      if (sibling === el) continue;
      const s = sibling.getBoundingClientRect();
      const sameColumn = Math.abs(s.left - r.left) <= 8 && Math.abs(s.width - r.width) <= r.width * 0.1;
      if (sameColumn && s.height >= 150 && (sibling.innerText || '').trim().length >= 80) similar++;
    }
    return similar >= 2;
  }

  function postByLayout() {
    const main = document.querySelector('main') || document.body;
    const mr = main.getBoundingClientRect();
    // The post column is not always in the middle of the page (search results put it on
    // the left), so probe across the width, starting from the centre.
    for (const across of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78]) {
      const x = Math.min(Math.max(mr.left + mr.width * across, 10), window.innerWidth - 10);
      for (const down of [0.4, 0.55, 0.25, 0.7]) {
        let el = document.elementFromPoint(x, vh * down);
        let best = null;
        while (el && el !== document.body && el !== document.documentElement) {
          if (looksLikeFeedItem(el)) best = el;
          el = el.parentElement;
        }
        if (best) return best;
      }
    }
    return null;
  }

  function mostVisible(posts) {
    let best = null;
    let bestScore = -1;
    for (const el of posts) {
      const r = el.getBoundingClientRect();
      // A post that covers the reading line (40% down the screen) wins outright.
      const coversReadingLine = r.top <= vh * 0.4 && r.bottom >= vh * 0.4;
      const score = visibleHeight(r) + (coversReadingLine ? vh : 0);
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }
    return best;
  }

  function firstText(root, selectors) {
    for (const selector of selectors) {
      const text = textOf(root.querySelector(selector));
      if (text) return text;
    }
    return '';
  }

  const selection = clean(String(window.getSelection ? window.getSelection() : ''));
  const hasSelection = selection.length >= 40;

  let container = null;
  let method = '';

  if (hasSelection) {
    const anchor = window.getSelection().anchorNode;
    const start = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement);
    if (start) {
      for (const selector of POST_SELECTORS) {
        container = start.closest(selector);
        if (container) break;
      }
    }
    method = 'selection';
  }
  if (!container) {
    const posts = postsBySelector();
    if (posts.length) {
      container = mostVisible(posts);
      method = method || 'selector';
    }
  }
  if (!container) {
    container = postByLayout();
    if (container) method = method || 'layout';
  }

  if (!container && !hasSelection) {
    return { ok: false, reason: 'no-post' };
  }

  // LinkedIn cuts long posts off behind a "…more" button. Open it so the whole post is read.
  if (container) {
    const toggles = [
      ...container.querySelectorAll('[data-testid="expandable-text-button"]'),
      ...container.querySelectorAll('button, [role="button"]'),
    ];
    for (const toggle of toggles) {
      if (toggle.tagName === 'A' || toggle.hasAttribute('href')) continue;
      const label = (toggle.innerText || toggle.textContent || '').trim();
      if (/^(…|\.\.\.)?\s*(see\s+)?more$/i.test(label)) {
        toggle.click();
        await new Promise((resolve) => setTimeout(resolve, 250));
        break;
      }
    }
  }

  const result = {
    ok: true,
    method,
    bodyText: '',
    fullText: '',
    authorName: '',
    authorHeadline: '',
    authorUrl: '',
    mailtos: [],
    postUrl: '',
  };

  if (container) {
    result.fullText = textOf(container);
    result.bodyText = firstText(container, [
      '[data-testid="expandable-text-box"]',
      '.update-components-update-v2__commentary',
      '.feed-shared-update-v2__description',
      '.update-components-text',
      '.feed-shared-inline-show-more-text',
      '.feed-shared-text',
      '[data-test-id="main-feed-activity-card__commentary"]',
      '.attributed-text-segment-list__content',
    ]);
    result.authorName = firstText(container, [
      '.update-components-actor__title span[dir="ltr"] span[aria-hidden="true"]',
      '.update-components-actor__title span[aria-hidden="true"]',
      '.update-components-actor__name span[aria-hidden="true"]',
      '.update-components-actor__name',
      '.feed-shared-actor__name',
    ]);
    result.authorHeadline = firstText(container, [
      '.update-components-actor__description span[aria-hidden="true"]',
      '.update-components-actor__description',
      '.feed-shared-actor__description',
    ]);
    // The author's link is the one whose text carries the connection degree ("Name • 2nd").
    // A "So-and-so likes this" link above it has no degree, so it is not mistaken for the author.
    const degree = /•\s*(?:1st|2nd|3rd\+?|following)\b/i;
    const links = [...container.querySelectorAll('a[href*="/in/"], a[href*="/company/"]')];
    const byDegree = links.find((a) => degree.test(a.innerText || ''));
    if (byDegree && !result.authorName) result.authorName = clean(byDegree.innerText).split('•')[0].trim();
    const profileLink =
      byDegree ||
      container.querySelector('.update-components-actor__meta-link') ||
      container.querySelector('.update-components-actor__container a[href*="/in/"]') ||
      (result.authorName ? null : links[0]);
    if (profileLink) result.authorUrl = profileLink.href.split('?')[0];

    result.mailtos = [...container.querySelectorAll('a[href^="mailto:"]')]
      .map((a) => decodeURIComponent(a.getAttribute('href').slice(7).split('?')[0]).trim())
      .filter(Boolean);

    const urnHolder = container.closest('[data-urn]') || container.querySelector('[data-urn]') || container.closest('[data-id]');
    const urn = urnHolder && (urnHolder.getAttribute('data-urn') || urnHolder.getAttribute('data-id'));
    if (urn && /^urn:li:(activity|ugcPost|share):\d+/.test(urn)) {
      result.postUrl = `https://www.linkedin.com/feed/update/${urn}/`;
    }
  }

  if (hasSelection) result.bodyText = selection;
  return result;
}
